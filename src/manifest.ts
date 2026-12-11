/**
 * The models homr-web reads with: where each is on Hugging Face, at one commit, with its size and SHA-256. The same as
 * models.json (src/manifest.test.ts checks it); the page downloads them, the library never does.
 */
import type { ModelName } from './homr/models.ts';

export interface Model {
  name: ModelName;
  url: string;
  bytes: number;
  sha256: string;
}

export const MODELS: readonly Model[] = [
  {
    name: 'segmentation',
    url: 'https://huggingface.co/hyperraccoon/homr-web/resolve/f1b4bc68b55fa54fe77350e5560dc3c2c7109850/segnet_308-3296ccd40960f90ca6ab9c035cca945675d30a0f.onnx',
    bytes: 57311361,
    sha256: '6ed36640db4ef5d223098b6d5efe4eda97c66b24a2c72faab8a018c749003a8d',
  },
  {
    name: 'encoder',
    url: 'https://huggingface.co/hyperraccoon/homr-web/resolve/f1b4bc68b55fa54fe77350e5560dc3c2c7109850/encoder_pytorch_model_617-b37c78a93962ecd3b4d64c17c1e4e9452e695497.onnx',
    bytes: 52827838,
    sha256: '5d3e126bf82659119f043d02e175049fb6caee258d10722655baa2e5dbbc0101',
  },
  {
    name: 'decoder',
    url: 'https://huggingface.co/hyperraccoon/homr-web/resolve/f1b4bc68b55fa54fe77350e5560dc3c2c7109850/decoder_pytorch_model_617-b37c78a93962ecd3b4d64c17c1e4e9452e695497.onnx',
    bytes: 47357593,
    sha256: 'a9ec701ded132e720807b1d0910bc6ee0677cba1c2807a4d4c82cdf5ba48c691',
  },
  {
    name: 'staffRelations',
    url: 'https://huggingface.co/hyperraccoon/homr-web/resolve/f1b4bc68b55fa54fe77350e5560dc3c2c7109850/staff_relations_pdmx2-cc40992a36690003f7ed2bebe197016f19242fa6.onnx',
    bytes: 1573197,
    sha256: '893336b40287303b335b3c9ff9c678316e6f00d95e87973fe12cd0e4d0b2a582',
  },
  {
    name: 'staffPieces',
    url: 'https://huggingface.co/hyperraccoon/homr-web/resolve/f1b4bc68b55fa54fe77350e5560dc3c2c7109850/staff_pieces_h1-165e413e0edb2d8d2486e2bface8f345e6641ec9.onnx',
    bytes: 1378747,
    sha256: '24c77f647cb0f8f01480089c2f43648c7aead76e75d0ab26667445f3e2fd3f65',
  },
  {
    name: 'numbers',
    url: 'https://huggingface.co/hyperraccoon/homr-web/resolve/f1b4bc68b55fa54fe77350e5560dc3c2c7109850/numbers_v1.onnx',
    bytes: 14226192,
    sha256: '9631b7de3c1300f1388d1580d1ed455a9bf19bf4c65be68c16da93ee5b4f8f48',
  },
];
