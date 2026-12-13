export function renderLegalPage(type) {
  const isTerms = type === 'terms';
  const title = isTerms ? 'Termos de Uso — ValidaCozinha' : 'Política de Privacidade (LGPD) — ValidaCozinha';
  const body = isTerms
    ? `
      <h1>Termos de Uso — ValidaCozinha</h1>
      <p><strong>1. Finalidade Operacional:</strong> O ValidaCozinha é uma ferramenta de apoio operacional para padronização de etiquetas e controle interno de validade (PVPS) inspirada nos campos da RDC 216/2004 da ANVISA. O sistema <strong>não substitui</strong> consultoria técnica presencial de nutricionista, médico veterinário ou Responsável Técnico (RT) legalmente habilitado.</p>
      <p><strong>2. Faixa Etária e Contratação:</strong> Uso recomendado para profissionais maiores de 16 anos. A contratação de assinaturas pagas (Plano Bairro e Plano Pro) é restrita a maiores de 18 anos ou representantes legais de pessoas jurídicas.</p>
      <p><strong>3. Disponibilidade e Planos:</strong> Planos mensais sem fidelidade, com renovação via PIX. O cancelamento pode ser solicitado a qualquer momento.</p>
    `
    : `
      <h1>Política de Privacidade (LGPD) — ValidaCozinha</h1>
      <p><strong>1. Conformidade LGPD (Lei nº 13.709/2018):</strong> Coletamos apenas os dados estritamente necessários para operação da cozinha (nome do estabelecimento, nome dos operadores responsáveis pelas etiquetas e telefone para alertas opcionais).</p>
      <p><strong>2. Segurança e Armazenamento:</strong> Os registros são armazenados localmente de forma atômica, sem venda ou compartilhamento com terceiros.</p>
      <p><strong>3. Direitos do Titular:</strong> Você pode solicitar exportação ou exclusão definitiva dos dados do seu estabelecimento a qualquer momento pelo suporte.</p>
    `;

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 760px; margin: 40px auto; padding: 0 20px; color: #1e293b; line-height: 1.6; }
    h1 { color: #065f46; }
    a { color: #065f46; font-weight: 600; }
  </style>
</head>
<body>
  ${body}
  <p><a href="/">← Voltar para o ValidaCozinha</a></p>
</body>
</html>`;
}
