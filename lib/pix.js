/**
 * Gerador nativo de payload PIX EMV (BR Code - Banco Central) com CRC-16/CCITT-FALSE.
 */
export function generatePixPayload({ pixKey, name, city, amount, txId = 'VALIDACOZ' }) {
  const formatField = (id, value) => {
    const str = String(value);
    return `${id}${String(str.length).padStart(2, '0')}${str}`;
  };

  const cleanText = (txt, max) =>
    String(txt || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9 ]/g, '')
      .trim()
      .slice(0, max) || 'NAO INFORMADO';

  const merchantAccountInfo = [
    formatField('00', 'br.gov.bcb.pix'),
    formatField('01', pixKey)
  ].join('');

  const payload = [
    formatField('00', '01'),
    formatField('26', merchantAccountInfo),
    formatField('52', '0000'),
    formatField('53', '986'),
    amount ? formatField('54', Number(amount).toFixed(2)) : '',
    formatField('58', 'BR'),
    formatField('59', cleanText(name, 25)),
    formatField('60', cleanText(city, 15)),
    formatField('62', formatField('05', cleanText(txId, 25))),
    '6304'
  ].join('');

  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return payload + crc.toString(16).toUpperCase().padStart(4, '0');
}

export function getPixQrCodeUrl(payloadPix) {
  return `https://api.qrserver.com/v1/create-qr-code/?size=280x280&data=${encodeURIComponent(payloadPix)}`;
}
