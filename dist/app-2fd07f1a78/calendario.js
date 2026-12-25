/** Contas do calendário: funções puras. Um mês é texto AAAA-MM. */
import { cortesPorOrdem, partes } from './regras.js';
export function mudarMes(mes, n) {
    const [ano, m] = partes(mes);
    return new Date(Date.UTC(ano, m - 1 + n, 1)).toISOString().slice(0, 7);
}
/** Os dias do mês em semanas de segunda a domingo. null são as casas vazias antes do dia 1 e depois do último. */
export function grelha(mes) {
    const [ano, m] = partes(mes);
    const antes = (new Date(Date.UTC(ano, m - 1, 1)).getUTCDay() + 6) % 7; // getUTCDay: domingo é 0
    const dias = new Date(Date.UTC(ano, m, 0)).getUTCDate();
    return Array.from({ length: Math.ceil((antes + dias) / 7) * 7 }, (_, i) => {
        const d = i - antes + 1;
        return d >= 1 && d <= dias ? `${mes}-${String(d).padStart(2, '0')}` : null;
    });
}
/** Cortes e pagamentos do mês, arrumados por dia. Os cortes de cada dia ficam por hora, com os sem hora primeiro. */
export function diasDoMes(clientes, mes) {
    const dias = new Map();
    const noDia = (dia) => {
        let d = dias.get(dia);
        if (!d)
            dias.set(dia, d = { cortes: [], pagamentos: [] });
        return d;
    };
    for (const cliente of clientes) {
        for (const [i, plano] of cliente.planos.entries()) {
            if (plano.pago.startsWith(mes))
                noDia(plano.pago).pagamentos.push({ cliente, plano, renovacao: i > 0 });
            for (const [j, corte] of cortesPorOrdem(plano).entries()) {
                if (corte.dia?.startsWith(mes))
                    noDia(corte.dia).cortes.push({ cliente, plano, corte, ordem: j + 1 });
            }
        }
    }
    const nome = (a, b) => a.cliente.nome.localeCompare(b.cliente.nome, 'pt');
    for (const d of dias.values()) {
        d.cortes.sort((a, b) => (a.corte.hora ?? '').localeCompare(b.corte.hora ?? '') || nome(a, b));
        d.pagamentos.sort(nome);
    }
    return dias;
}
export function totais(dias) {
    const todos = [...dias.values()];
    const pagamentos = todos.flatMap((d) => d.pagamentos);
    return {
        cortes: todos.reduce((n, d) => n + d.cortes.length, 0),
        pagamentos: pagamentos.length,
        recebidoCentimos: pagamentos.reduce((n, p) => n + p.plano.valorCentimos, 0),
    };
}
export function cortesSemData(clientes) {
    return clientes.flatMap((c) => c.planos).flatMap((p) => p.cortes).filter((c) => c.dia === null).length;
}
/** Último mês a que se pode andar: o atual, ou um posterior se houver registos com data errada, para os encontrar. */
export function ultimoMes(clientes, hoje) {
    return clientes.flatMap((c) => c.planos).flatMap((p) => [p.pago, ...p.cortes.map((c) => c.dia ?? '')])
        .reduce((maior, dia) => (dia > maior ? dia : maior), hoje).slice(0, 7);
}
