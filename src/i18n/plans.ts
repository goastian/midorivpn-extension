import { popupLocale } from './popup';

const messages = {
    es: {
        choose: 'Elige tu plan', free: 'Continuar gratis', paid: 'Ver planes de pago',
        allowance: '{data} al mes para navegar con Midori VPN.',
        paidHelp: 'Consulta los planes y sus precios en Astian Payments.',
        checkoutUnavailable: 'El pago todavía no está disponible.',
        remaining: '{data} disponibles', renew: 'Se renueva el {date}',
        exhausted: 'Agotaste los datos de este mes.', upgrade: 'Mejorar plan',
        unlimited: 'Datos ilimitados', unlimitedUntil: 'Hasta el {date}',
        upgradeDisconnect: 'Al abrir el pago, se desconectará la VPN para que puedas acceder.',
        unavailable: 'No se pudo actualizar el saldo.',
    },
    en: {
        choose: 'Choose your plan', free: 'Continue for free', paid: 'See paid plans',
        allowance: '{data} per month for browsing with Midori VPN.',
        paidHelp: 'Compare plans and prices on Astian Payments.',
        checkoutUnavailable: 'Checkout is currently unavailable.',
        remaining: '{data} left', renew: 'Resets on {date}',
        exhausted: 'You’ve used all your data for this month.', upgrade: 'Upgrade',
        unlimited: 'Unlimited data', unlimitedUntil: 'Until {date}',
        upgradeDisconnect: 'The VPN will disconnect when checkout opens so you can access it.',
        unavailable: 'Could not refresh your data balance.',
    },
    pt: {
        choose: 'Escolha seu plano', free: 'Continuar grátis', paid: 'Ver planos pagos',
        allowance: '{data} por mês para navegar com Midori VPN.',
        paidHelp: 'Compare os planos e preços no Astian Payments.',
        checkoutUnavailable: 'O pagamento está indisponível no momento.',
        remaining: '{data} disponíveis', renew: 'Renova em {date}',
        exhausted: 'Você usou todos os dados deste mês.', upgrade: 'Mudar de plano',
        unlimited: 'Dados ilimitados', unlimitedUntil: 'Até {date}',
        upgradeDisconnect: 'A VPN será desconectada ao abrir o pagamento para que você possa acessá-lo.',
        unavailable: 'Não foi possível atualizar o saldo de dados.',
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
