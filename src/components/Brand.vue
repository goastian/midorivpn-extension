<template>
    <header class="brand-header row items-center justify-between">
        <div class="brand-lockup row items-center">
            <img src="/brand/astian-logo.webp" class="astian-logo" width="65" height="20" alt="Astian" />
            <span class="brand-rule" aria-hidden="true"></span>
            <img src="/icons/logo.png" class="vpn-logo" width="126" height="16" alt="MidoriVPN" />
        </div>
        <slot />
    </header>
</template>

<style scoped>
.brand-header {
    position: relative;
    z-index: var(--layer-menu);
    flex: 0 0 64px;
    min-height: 64px;
    padding: 0 20px;
    background: var(--paper);
    border-bottom: 1px solid var(--line-soft);
    gap: 12px;
}
.brand-lockup { gap: 12px; min-width: 0; }
.brand-rule { width: 1px; height: 22px; background: var(--line); flex-shrink: 0; }
.astian-logo { width: 65px; height: auto; }
.vpn-logo { width: 126px; max-width: 100%; min-width: 0; height: auto; flex-shrink: 1; }
img { display: block; object-fit: contain; }
@media (max-width: 350px) {
    .brand-header { padding-inline: 16px; }
    .brand-lockup { gap: 9px; }
    .vpn-logo { width: 112px; }
}
</style>
