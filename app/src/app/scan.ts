import { Capacitor } from '@capacitor/core';
import { BarcodeFormat, BarcodeScanner } from '@capacitor-mlkit/barcode-scanning';
import { parsePairing } from './pairing';
import type { Pairing } from './protocol';

export const canScan = () => Capacitor.isNativePlatform();

export async function scanPairing(): Promise<Pairing | null> {
  if (!canScan()) return null;
  try {
    const perm = await BarcodeScanner.requestPermissions();
    if (perm.camera !== 'granted' && perm.camera !== 'limited') return null;
    const { barcodes } = await BarcodeScanner.scan({ formats: [BarcodeFormat.QrCode] });
    return parsePairing(barcodes[0]?.rawValue ?? '');
  } catch {
    return null; // user cancelled or scanner unavailable
  }
}
