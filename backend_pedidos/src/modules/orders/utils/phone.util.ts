import { ValidateBy } from 'class-validator';

/**
 * Pasa el teléfono del cliente al formato que exige wa.me: código de país y sin
 * símbolos. Los números argentinos quedan como 549 + área + número (sin 0 ni 15).
 * Devuelve null si faltan dígitos para saber a quién pertenece (ej. sin área).
 */
export function toWhatsappNumber(phone: string): string | null {
  const trimmed = phone.trim();
  const digits = trimmed.replace(/\D/g, '').replace(/^00/, '');
  const isInternational = trimmed.startsWith('+') || trimmed.startsWith('00');

  if (isInternational && !digits.startsWith('54')) {
    return digits.length >= 8 ? digits : null;
  }

  // Ningún código de área argentino empieza con 54: ese prefijo es el país.
  let national = digits.replace(/^54/, '').replace(/^0/, '');
  if (national.length === 11 || national.length === 13) {
    national = national.replace(/^9/, '');
  }
  national = national.replace(/^0/, '');
  if (national.length === 12) {
    // área (11, 3 o 4 dígitos) + 15 + número
    national = national.replace(/^(11|[23]\d{2,3}?)15(?=\d{6,8}$)/, '$1');
  }

  if (/^(11|[23]\d)\d{8}$/.test(national)) return `549${national}`;
  // Sin "+", pero con largo de número extranjero que ya trae código de país.
  if (
    !digits.startsWith('54') &&
    !digits.startsWith('0') &&
    digits.length > 10
  ) {
    return digits;
  }
  return null;
}

/**
 * El teléfono tiene que alcanzar para armar el enlace de WhatsApp, así que el
 * código de área es obligatorio. El frontend repite la regla en lib/utils/phone.ts.
 */
export function HasAreaCode(): PropertyDecorator {
  return ValidateBy({
    name: 'hasAreaCode',
    validator: {
      validate: (value) =>
        typeof value === 'string' && toWhatsappNumber(value) !== null,
      defaultMessage: () =>
        'El teléfono está incompleto: escribilo con el código de área (ej. 11 2345 6789)',
    },
  });
}
