/**
 * Standard Modbus RTU CRC-16 (polynomial 0xA001, initial value 0xFFFF).
 * Returns a 16-bit unsigned integer; transmitted low byte first, high byte second.
 */
export function computeCrc16(data: Uint8Array, length = data.length): number {
  let crc = 0xffff;
  for (let i = 0; i < length; i++) {
    crc ^= data[i];
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x0001) !== 0) {
        crc = (crc >>> 1) ^ 0xa001;
      } else {
        crc = crc >>> 1;
      }
    }
  }
  return crc & 0xffff;
}

export function appendCrc16(payload: Uint8Array): Uint8Array {
  const frame = new Uint8Array(payload.length + 2);
  frame.set(payload, 0);
  const crc = computeCrc16(payload);
  frame[payload.length] = crc & 0xff; // CRC Low
  frame[payload.length + 1] = (crc >>> 8) & 0xff; // CRC High
  return frame;
}

export function verifyCrc16(frame: Uint8Array): boolean {
  if (frame.length < 4) return false;
  const expected = computeCrc16(frame, frame.length - 2);
  const actual = frame[frame.length - 2] | (frame[frame.length - 1] << 8);
  return expected === actual;
}

export function toHexString(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
    .join(' ');
}
