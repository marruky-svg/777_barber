/**
 * O que o barbeiro pode fazer. Cada ação recebe os dados, valida e devolve dados novos, sem alterar os que recebeu.
 * Quem grava é dados.ts, que as corre dentro de uma transação.
 */
import * as r from './regras.js';
import { ErroApp } from './regras.js';
const novoId = () => crypto.randomUUID();
function procurar(dados, id) {
    const cliente = dados.clientes.find((c) => c.id === id);
    if (!cliente)
        throw new ErroApp('cliente_apagado', 'Este cliente já foi apagado.');
    return cliente;
}
function comCliente(dados, cliente) {
    const clientes = dados.clientes.map((c) => (c.id === cliente.id ? cliente : c));
    return { dados: { ...dados, clientes }, cliente };
}
function comPlanoAtual(cliente, cortes) {
    const plano = r.planoAtual(cliente.planos);
    return { ...cliente, planos: [...cliente.planos.slice(0, -1), { ...plano, cortes }] };
}
function tipoAtivo(dados, tipoId) {
    const tipo = dados.definicoes.tipos.find((t) => t.id === tipoId && !t.arquivado);
    if (!tipo)
        throw new ErroApp('tipo_invalido', 'Escolhe um tipo de plano.');
    return tipo;
}
function criarPlano(tipo, pago, valorCentimos, extra, cortes) {
    r.validarCentimos(valorCentimos);
    return { id: novoId(), tipoId: tipo.id, tipoNome: tipo.nome, pago, valorCentimos, total: tipo.cortes + extra, extra, cortes };
}
export function criarCliente(dados, novo, agora) {
    r.validarNumeroClientes(dados.clientes.length + 1);
    const nome = r.normalizarNome(novo.nome);
    const telemovel = r.normalizarTelemovel(novo.telemovel);
    r.validarTelemovelUnico(dados.clientes, telemovel);
    const tipo = tipoAtivo(dados, novo.tipoId);
    r.validarDia(novo.pago);
    r.validarPagamentoNoFuturo(novo.pago, agora.dia);
    r.validarUsados(novo.usados, tipo.cortes);
    // Pagou hoje e só tem um corte: é o de agora, e a hora sabe-se. Nos outros casos só se sabe o dia do primeiro.
    const hora = novo.usados === 1 && novo.pago === agora.dia ? agora.hora : null;
    const cortes = Array.from({ length: novo.usados }, (_, i) => ({ id: novoId(), dia: i === 0 ? novo.pago : null, hora: i === 0 ? hora : null, inicial: true }));
    const cliente = { id: novoId(), nome, telemovel, planos: [criarPlano(tipo, novo.pago, novo.valorCentimos, 0, cortes)] };
    return { dados: { ...dados, clientes: [...dados.clientes, cliente] }, cliente };
}
export function editarCliente(dados, id, nome, telemovel) {
    const cliente = procurar(dados, id);
    const numero = r.normalizarTelemovel(telemovel);
    r.validarTelemovelUnico(dados.clientes, numero, id);
    return comCliente(dados, { ...cliente, nome: r.normalizarNome(nome), telemovel: numero });
}
export function apagarCliente(dados, id) {
    procurar(dados, id);
    return { dados: { ...dados, clientes: dados.clientes.filter((c) => c.id !== id) } };
}
/** Serve o corte de agora (`quando` = agora) e o corte esquecido (`quando` escolhido). */
export function registarCorte(dados, id, quando, agora, confirmar) {
    const cliente = procurar(dados, id);
    const plano = r.planoAtual(cliente.planos);
    r.validarDia(quando.dia);
    r.validarHora(quando.hora);
    r.validarCorteNoFuturo(quando.dia, quando.hora, agora);
    r.validarCorteDepoisDoPagamento(quando.dia, plano.pago);
    if (plano.cortes.length >= plano.total)
        throw new ErroApp('plano_gasto', 'Este plano já não tem cortes. Renova primeiro.');
    r.validarDentroDoPrazo(quando.dia, plano.pago, dados.definicoes.prazo);
    r.validarMesmoDia(cliente.planos, quando.dia, confirmar);
    return comCliente(dados, comPlanoAtual(cliente, [...plano.cortes, { id: novoId(), ...quando, inicial: false }]));
}
/**
 * Corrige a data e a hora de um corte de qualquer plano. A hora só pode ficar vazia nos cortes de quem já ia a meio.
 * O prazo não conta aqui: o corte já foi gasto, e a data só diz a verdade sobre o que aconteceu.
 */
export function corrigirCorte(dados, id, corteId, dia, hora, agora, confirmar) {
    const cliente = procurar(dados, id);
    const indice = cliente.planos.findIndex((p) => p.cortes.some((c) => c.id === corteId));
    const plano = cliente.planos[indice];
    const corte = plano?.cortes.find((c) => c.id === corteId);
    if (!plano || !corte)
        throw new ErroApp('corte_apagado', 'Este corte já foi apagado.');
    r.validarDia(dia);
    if (hora !== null || !podeNaoTerHora(corte, indice))
        r.validarHora(hora ?? '');
    r.validarCorteNoFuturo(dia, hora, agora);
    r.validarCorteDepoisDoPagamento(dia, plano.pago);
    if (dia !== corte.dia)
        r.validarMesmoDia(cliente.planos, dia, confirmar, corteId);
    const cortes = plano.cortes.map((c) => (c.id === corteId ? { ...c, dia, hora } : c));
    return comCliente(dados, { ...cliente, planos: cliente.planos.map((p) => (p === plano ? { ...p, cortes } : p)) });
}
export const podeNaoTerHora = (corte, indicePlano) => corte.inicial && indicePlano === 0;
export function apagarCorte(dados, id, corteId) {
    const cliente = procurar(dados, id);
    const { cortes } = r.planoAtual(cliente.planos);
    if (!cortes.some((c) => c.id === corteId))
        throw new ErroApp('plano_antigo', 'Só dá para apagar cortes do plano atual.');
    return comCliente(dados, comPlanoAtual(cliente, cortes.filter((c) => c.id !== corteId)));
}
export function renovar(dados, id, nova, agora, confirmar) {
    const cliente = procurar(dados, id);
    if (r.planoAtual(cliente.planos).id !== nova.planoId) {
        throw new ErroApp('plano_mudou', 'O plano deste cliente mudou entretanto. Fecha, confirma o cartão e repete se for preciso.');
    }
    r.validarNumeroPlanos(cliente.planos.length + 1);
    const tipo = tipoAtivo(dados, nova.tipoId);
    const extra = r.validarRenovacao(cliente.planos, dados.definicoes.prazo, agora.dia, nova.pago);
    const cortes = [];
    if (nova.horaCorte !== null) {
        r.validarHora(nova.horaCorte);
        r.validarCorteNoFuturo(nova.pago, nova.horaCorte, agora);
        r.validarMesmoDia(cliente.planos, nova.pago, confirmar);
        cortes.push({ id: novoId(), dia: nova.pago, hora: nova.horaCorte, inicial: true });
    }
    return comCliente(dados, { ...cliente, planos: [...cliente.planos, criarPlano(tipo, nova.pago, nova.valorCentimos, extra, cortes)] });
}
/**
 * Corrige a data e o valor de um pagamento. A data fica entre os pagamentos dos planos vizinhos e nunca depois de um
 * corte do plano. O corte sem hora posto no dia do pagamento, de quem já ia a meio, acompanha a data.
 */
export function corrigirPagamento(dados, id, planoId, pago, valorCentimos, agora, confirmar) {
    const cliente = procurar(dados, id);
    const indice = cliente.planos.findIndex((p) => p.id === planoId);
    const plano = cliente.planos[indice];
    if (!plano)
        throw new ErroApp('plano_apagado', 'Este pagamento já foi anulado.');
    r.validarCentimos(valorCentimos);
    let { cortes } = plano;
    if (pago !== plano.pago) {
        r.validarDia(pago);
        r.validarPagamentoNoFuturo(pago, agora.dia);
        const anterior = cliente.planos[indice - 1];
        const seguinte = cliente.planos[indice + 1];
        if (anterior) {
            r.validarOrdemPagamentos(pago, anterior.pago);
            r.validarPagamentoDepoisDoPrazo(anterior, dados.definicoes.prazo, pago);
        }
        if (seguinte && pago > seguinte.pago) {
            throw new ErroApp('data_depois_do_seguinte', `O plano seguinte foi pago a ${r.diaPt(seguinte.pago)}. Este não pode ser depois.`);
        }
        const acompanha = (c) => podeNaoTerHora(c, indice) && c.hora === null && c.dia === plano.pago;
        const primeiro = plano.cortes.filter((c) => c.dia !== null && !acompanha(c)).map((c) => c.dia).sort()[0];
        if (primeiro !== undefined && pago > primeiro) {
            throw new ErroApp('corte_antes_do_pagamento', `Este plano tem um corte a ${r.diaPt(primeiro)}. O pagamento não pode ser depois.`);
        }
        for (const c of plano.cortes.filter(acompanha))
            r.validarMesmoDia(cliente.planos, pago, confirmar, c.id);
        cortes = plano.cortes.map((c) => (acompanha(c) ? { ...c, dia: pago } : c));
    }
    const planos = cliente.planos.map((p) => (p === plano ? { ...p, pago, valorCentimos, cortes } : p));
    return comCliente(dados, { ...cliente, planos });
}
export function anularRenovacao(dados, id, planoId) {
    const cliente = procurar(dados, id);
    if (r.planoAtual(cliente.planos).id !== planoId)
        throw new ErroApp('plano_antigo', 'Só dá para anular a última renovação.');
    if (cliente.planos.length === 1)
        throw new ErroApp('primeiro_plano', 'O primeiro plano não se anula. Podes apagar o cliente.');
    if (!r.podeAnularRenovacao(cliente.planos)) {
        throw new ErroApp('plano_com_cortes', 'Esta renovação já tem cortes registados. Apaga-os primeiro.');
    }
    return comCliente(dados, { ...cliente, planos: cliente.planos.slice(0, -1) });
}
/**
 * Botão Anular do aviso: volta a pôr o cliente como estava (`antes`, ou undefined se foi criado agora), mas só se
 * ainda estiver exatamente como a ação o deixou (`depois`). Assim nunca desfaz nada mais recente.
 */
export function reporCliente(dados, antes, depois) {
    const agora = dados.clientes.find((c) => c.id === depois.id);
    if (JSON.stringify(agora) !== JSON.stringify(depois)) {
        throw new ErroApp('mudou_entretanto', 'Este cliente já teve outra alteração. Não anulei nada: vê a ficha.');
    }
    if (!antes)
        return apagarCliente(dados, depois.id);
    r.validarTelemovelUnico(dados.clientes, antes.telemovel, antes.id);
    return comCliente(dados, antes);
}
export function guardarTipo(dados, id, nome, precoCentimos, cortes) {
    r.validarCentimos(precoCentimos);
    r.validarNumeroCortes(cortes);
    const campos = { nome: r.normalizarNome(nome, 40), precoCentimos, cortes };
    const { tipos } = dados.definicoes;
    if (id !== null)
        procurarTipo(dados, id);
    return comTipos(dados, id === null
        ? [...tipos, { id: novoId(), ...campos, arquivado: false }]
        : tipos.map((t) => (t.id === id ? { ...t, ...campos } : t)));
}
function procurarTipo(dados, id) {
    if (!dados.definicoes.tipos.some((t) => t.id === id))
        throw new ErroApp('tipo_apagado', 'Este tipo de plano já não existe. Nada mudou.');
}
export function arquivarTipo(dados, id, arquivado) {
    procurarTipo(dados, id);
    return comTipos(dados, dados.definicoes.tipos.map((t) => (t.id === id ? { ...t, arquivado } : t)));
}
function comTipos(dados, tipos) {
    r.validarTipos(tipos);
    return { dados: { ...dados, definicoes: { ...dados.definicoes, tipos } } };
}
export function mudarPrazo(dados, prazo) {
    return { dados: { ...dados, definicoes: { ...dados.definicoes, prazo } } };
}
