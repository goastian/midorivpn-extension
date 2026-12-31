import { popupLocale } from './popup';

const messages = {
    es: {
        choose: 'Elige tu plan', free: 'Continuar gratis', paid: 'Ver planes de pago',
        allowance: '{data} al mes para navegar con Midori VPN.',
        freeHelp: 'Usa Midori VPN con tu cuenta gratuita.',
        paidHelp: 'Compara los planes de pago en vpn.astian.org.',
        checkoutUnavailable: 'No se pudo abrir la página de planes.',
        plan: 'Tu plan', freePlan: 'Plan gratuito', paidPlan: 'Plan de pago',
        used: 'Consumidos', left: 'Restantes', speed: 'Velocidad media',
        goToCheckout: 'Ir al pago en Astian',
        measuring: 'Calculando…', usageUnavailable: 'El servidor no está informando el consumo.',
        loading: 'Consultando el plan…',
        renew: 'Se renueva el {date}',
        exhausted: 'Agotaste los datos de este mes.', upgrade: 'Mejorar plan',
        unlimited: 'Datos ilimitados', unlimitedUntil: 'Hasta el {date}',
        upgradeDisconnect: 'Al abrir el pago, se desconectará la VPN para que puedas acceder.',
        unavailable: 'No se pudo actualizar el saldo.',
        rewardTitle: 'Consigue {data} extra para tu VPN',
        rewardDetails: 'Tras verificar el registro, el bono dura hasta {days} días o hasta el próximo reinicio mensual. Es opcional.',
        rewardOpen: 'Ver oferta',
        rewardUnavailable: 'No se pudo abrir la oferta.',
        rewardOffline: 'Si la página no abre porque agotaste tus datos, puedes desconectar la VPN manualmente.',
    },
    en: {
        choose: 'Choose your plan', free: 'Continue for free', paid: 'See paid plans',
        allowance: '{data} per month for browsing with Midori VPN.',
        freeHelp: 'Use Midori VPN with your free account.',
        paidHelp: 'Compare paid plans on vpn.astian.org.',
        checkoutUnavailable: 'Could not open the plans page.',
        plan: 'Your plan', freePlan: 'Free plan', paidPlan: 'Paid plan',
        used: 'Used', left: 'Remaining', speed: 'Average speed',
        goToCheckout: 'Go to Astian checkout',
        measuring: 'Calculating…', usageUnavailable: 'The server is not reporting usage.',
        loading: 'Loading your plan…',
        renew: 'Resets on {date}',
        exhausted: 'You’ve used all your data for this month.', upgrade: 'Upgrade',
        unlimited: 'Unlimited data', unlimitedUntil: 'Until {date}',
        upgradeDisconnect: 'The VPN will disconnect when checkout opens so you can access it.',
        unavailable: 'Could not refresh your data balance.',
        rewardTitle: 'Get {data} extra for your VPN',
        rewardDetails: 'After registration is verified, the bonus lasts up to {days} days or until your next monthly reset. Participation is optional.',
        rewardOpen: 'View offer',
        rewardUnavailable: 'Could not open the offer.',
        rewardOffline: 'If the page won’t load because you ran out of data, you can disconnect the VPN manually.',
    },
    pt: {
        choose: 'Escolha seu plano', free: 'Continuar grátis', paid: 'Ver planos pagos',
        allowance: '{data} por mês para navegar com Midori VPN.',
        freeHelp: 'Use o Midori VPN com sua conta gratuita.',
        paidHelp: 'Compare os planos pagos em vpn.astian.org.',
        checkoutUnavailable: 'Não foi possível abrir a página de planos.',
        plan: 'Seu plano', freePlan: 'Plano gratuito', paidPlan: 'Plano pago',
        used: 'Usados', left: 'Restantes', speed: 'Velocidade média',
        goToCheckout: 'Ir para o pagamento na Astian',
        measuring: 'Calculando…', usageUnavailable: 'O servidor não está informando o consumo.',
        loading: 'Carregando seu plano…',
        renew: 'Renova em {date}',
        exhausted: 'Você usou todos os dados deste mês.', upgrade: 'Mudar de plano',
        unlimited: 'Dados ilimitados', unlimitedUntil: 'Até {date}',
        upgradeDisconnect: 'A VPN será desconectada ao abrir o pagamento para que você possa acessá-lo.',
        unavailable: 'Não foi possível atualizar o saldo de dados.',
        rewardTitle: 'Ganhe {data} extras para sua VPN',
        rewardDetails: 'Após verificar o cadastro, o bônus dura até {days} dias ou até a próxima renovação mensal. A participação é opcional.',
        rewardOpen: 'Ver oferta',
        rewardUnavailable: 'Não foi possível abrir a oferta.',
        rewardOffline: 'Se a página não abrir porque seus dados acabaram, você pode desconectar a VPN manualmente.',
    },
};

export const planMessages = messages[popupLocale];

export function formatPlanData(bytes: number): string {
    const unit = bytes >= 1_000_000_000 ? 'gigabyte' : 'megabyte';
    const value = unit === 'gigabyte' ? bytes / 1_000_000_000 : bytes / 1_000_000;
    return new Intl.NumberFormat(popupLocale, {
        style: 'unit', unit, maximumFractionDigits: 1,
    }).format(Math.floor(value * 10) / 10);
}

export function formatPlanSpeed(bitsPerSecond: number): string {
    const megabits = bitsPerSecond >= 1_000_000;
    const value = bitsPerSecond / (megabits ? 1_000_000 : 1_000);
    return `${new Intl.NumberFormat(popupLocale, { maximumFractionDigits: 1 }).format(value)} ${megabits ? 'Mbps' : 'kbps'}`;
}
