/* Copiar para folha de cálculo. Num ficheiro à parte por não tocar na página, e assim se poder testar. */

/**
 * Um valor começado por = + - @ (também na versão larga) seria lido como fórmula, e um começado por aspas
 * baralha as colunas ao colar. Nesses casos leva um apóstrofo à frente.
 */
export function celula(valor) {
  const texto = String(valor ?? '').replace(/[\t\r\n]/g, ' ').trim();
  return /^(["'＂＇]|\s*[=+\-@＝＋－＠−])/.test(texto) ? "'" + texto : texto;
}

export function linhasParaFolha(clientes) {
  const linhas = clientes.flatMap((c) => c.planos.map((p) => [
    c.nome, c.telemovel, p.pago, (p.precoCentimos / 100).toFixed(2).replace('.', ','), p.total, p.cortes.length,
    p.cortes.map((x) => x.dia || 'sem data').join(', '),
  ]));
  return [['Cliente', 'Telemóvel', 'Pago em', 'Valor', 'Cortes do plano', 'Usados', 'Datas dos cortes'], ...linhas]
    .map((l) => l.map(celula).join('\t')).join('\n');
}
