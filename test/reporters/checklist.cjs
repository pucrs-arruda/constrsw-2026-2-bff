/**
 * Relator de lista de verificação.
 *
 * O resumo padrão do Jest ("20 passed") prova pouco para quem assiste: não diz o que foi
 * verificado. Este relator imprime cada teste numerado, com o que ele prova e o resultado, para
 * a execução poder ser lida em voz alta durante a apresentação.
 *
 *   Teste 01  a saúde do BFF responde sem token .................. OK  (12 ms)
 *
 * Só imprime; não altera nada do que o Jest decide. Em caso de falha, mostra a primeira linha do
 * erro ao lado do teste, para não ser preciso rolar a saída atrás dela.
 */
const LARGURA = 78;

class ChecklistReporter {
  constructor(globalConfig, options = {}) {
    this.titulo = options.titulo ?? 'Verificação';
    this.numero = 0;
    this.falhas = [];
  }

  onRunStart() {
    process.stdout.write(`\n${this.titulo}\n${'─'.repeat(LARGURA)}\n`);
  }

  onTestCaseResult(_test, resultado) {
    this.numero += 1;
    const rotulo = `Teste ${String(this.numero).padStart(2, '0')}  ${resultado.title}`;
    const ok = resultado.status === 'passed';
    const duracao = resultado.duration == null ? '' : ` (${resultado.duration} ms)`;

    // Rótulo em largura fixa, para a coluna do resultado ficar reta mesmo com nomes longos.
    const texto =
      rotulo.length > LARGURA ? `${rotulo.slice(0, LARGURA - 1)}…` : rotulo;
    const pontos = '.'.repeat(Math.max(3, LARGURA - texto.length + 1));
    process.stdout.write(
      `${texto} ${pontos} ${(ok ? 'OK' : 'FALHOU').padEnd(6)}${duracao}\n`,
    );

    if (!ok) {
      const motivo = (resultado.failureMessages[0] ?? '').split('\n')[0].trim();
      this.falhas.push(`  Teste ${this.numero}: ${motivo}`);
    }
  }

  onRunComplete(_contexts, agregado) {
    const { numPassedTests: ok, numFailedTests: falhou, numTotalTests: total } = agregado;
    process.stdout.write(`${'─'.repeat(LARGURA)}\n`);

    if (falhou === 0) {
      process.stdout.write(`${total} de ${total} verificações passaram.\n\n`);
      return;
    }

    const verbo = falhou === 1 ? 'falhou' : 'falharam';
    process.stdout.write(`${ok} de ${total} passaram — ${falhou} ${verbo}:\n`);
    process.stdout.write(`${this.falhas.join('\n')}\n\n`);
  }
}

module.exports = ChecklistReporter;
