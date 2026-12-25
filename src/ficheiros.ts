/** Entregar ficheiros ao telemóvel: pela janela de partilha do sistema ou por transferência. */
import { perguntar } from './dialogos.ts';

export interface Ficheiro { nome: string; tipo: string; texto: string }

const paraFile = (f: Ficheiro) => new File([f.texto], f.nome, { type: f.tipo });

export function podePartilhar(f: Ficheiro): boolean {
  return navigator.canShare?.({ files: [paraFile(f)] }) ?? false;
}

function transferir(f: Ficheiro): void {
  const url = URL.createObjectURL(paraFile(f));
  const a = document.createElement('a');
  a.href = url;
  a.download = f.nome;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** true só quando há razões para crer que o ficheiro ficou mesmo guardado. `depois` é o que ele tem de fazer com a transferência. */
export async function entregar(f: Ficheiro, partilhar: boolean, depois = 'Já o encontraste?'): Promise<boolean> {
  if (partilhar) {
    try {
      // Só o ficheiro: com título, o iPhone pode juntar um segundo ficheiro de texto.
      await navigator.share({ files: [paraFile(f)] });
      return true;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return false; // ele fechou a janela de partilha
      // Há telemóveis que dizem que sim em canShare e depois recusam: segue por transferência.
    }
  }
  transferir(f);
  // O navegador não diz se a transferência acabou nem se ele a cancelou.
  return perguntar('O ficheiro ficou guardado?', `Está nas transferências do telemóvel, com o nome "${f.nome}". ${depois}`, 'Sim, está lá', 'Não');
}
