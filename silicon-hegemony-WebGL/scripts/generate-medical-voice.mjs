import { mkdirSync, writeFileSync } from 'node:fs';
import { makeMedicalVoice } from './medicalVoiceSynthesis.mjs';

const folder = new URL('../public/audio/medical/', import.meta.url);
mkdirSync(folder, { recursive: true });
for (const [id, name] of [['carePain','pain'],['careCall','call'],['careReply','reply']]) {
    const { sampleRate, samples } = makeMedicalVoice(id,1);
    const bytes = Buffer.alloc(44 + 2 * samples.length);
    bytes.write('RIFF',0); bytes.writeUInt32LE(bytes.length-8,4);
    bytes.write('WAVEfmt ',8); bytes.writeUInt32LE(16,16);
    bytes.writeUInt16LE(1,20); bytes.writeUInt16LE(1,22);
    bytes.writeUInt32LE(sampleRate,24); bytes.writeUInt32LE(sampleRate*2,28);
    bytes.writeUInt16LE(2,32); bytes.writeUInt16LE(16,34);
    bytes.write('data',36); bytes.writeUInt32LE(2*samples.length,40);
    for (let i=0;i<samples.length;i++) bytes.writeInt16LE(Math.round(samples[i]*32767),44+2*i);
    writeFileSync(new URL(name+'.wav',folder),bytes);
}
