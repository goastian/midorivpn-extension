import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';

const [referenceFile, baseline = '54ee00e'] = process.argv.slice(2);
if (!referenceFile) throw new Error('Pass the path to proxy-failover.ts from the reference package.');
const path = 'src/runtime/proxy-failover.ts';
const referenceSource = await readFile(referenceFile, 'utf8');
const candidateSource = await readFile(new URL('../' + path, import.meta.url), 'utf8');

function loadSelector(source) {
    return import('data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(source)).toString('base64'));
}

const { selectLowestMedian } = await loadSelector(referenceSource);
const { createBatchedSelector } = await loadSelector(candidateSource);
const candidates = Array.from({ length: 24 }, (_, index) => ({
    id: 'edge-' + String(index).padStart(2, '0'),
    endpoint: 'edge-' + index + '.example.test',
    probe_url: 'https://edge-' + index + '.example.test/.well-known/midorivpn/edge-health',
    port: 443,
    priority: 24 - index,
    country_code: 'DO',
    index,
}));

function rtt(index, seed, scenario) {
    if (scenario === 'fast-outside-batch') return index < 4 ? 75 + index : 12 + index;
    if (scenario === 'first-batch-down' && index < 4) return null;
    return index < 4 ? 26 + index : 24 + ((index * 19 + seed * 11) % 70);
}

async function measure(select, seed, scenario) {
    let probes = 0;
    const samples = new Map();
    const start = performance.now();
    const selected = await select(async ({ index }) => {
        probes += 1;
        const median = rtt(index, seed, scenario);
        const sample = (samples.get(index) ?? 0) + 1;
        samples.set(index, sample);
        const jitter = (sample - 2) * (1 + (index + seed) % 5);
        await delay(median === null ? 45 : median + jitter);
        return median === null ? null : median + jitter;
    });
    return {
        ms: performance.now() - start,
        probes,
        selected: selected?.id ?? null,
        median: selected ? rtt(selected.index, seed, scenario) : null,
    };
}

const selectors = {
    reference: (probe) => selectLowestMedian(candidates, probe),
    candidate: (probe) => createBatchedSelector(Date.now)(
        candidates, probe, async () => undefined, new AbortController().signal,
    ),
};

function percentile(values, fraction) {
    const sorted = values.toSorted((left, right) => left - right);
    return Math.round(sorted[Math.ceil(fraction * sorted.length) - 1] * 10) / 10;
}

const results = {};
for (const scenario of ['healthy', 'first-batch-down', 'fast-outside-batch']) {
    const measurements = { reference: [], candidate: [] };
    for (let seed = 0; seed < 30; seed += 1) {
        const variants = seed % 2 ? ['candidate', 'reference'] : ['reference', 'candidate'];
        for (const variant of variants) {
            measurements[variant].push(await measure(selectors[variant], seed, scenario));
        }
    }
    const gaps = measurements.candidate.flatMap((sample, index) => {
        const reference = measurements.reference[index];
        return sample.median === null || reference.median === null ? [] : [sample.median - reference.median];
    });
    results[scenario] = {
        variants: Object.fromEntries(Object.entries(measurements).map(([variant, runs]) => [
            variant,
            {
                succeeded: runs.filter((run) => run.selected !== null).length,
                p50Ms: percentile(runs.map((run) => run.ms), 0.5),
                p95Ms: percentile(runs.map((run) => run.ms), 0.95),
                probes: [...new Set(runs.map((run) => run.probes))],
            },
        ])),
        within20Ms: gaps.filter((gap) => gap <= 20).length,
        p95GapMs: percentile(gaps, 0.95),
    };
}
process.stdout.write(JSON.stringify({ baseline, repetitions: 30, results }, null, 2) + '\n');
