/** The six models homr reads a page with, as onnxruntime-web sessions made from bytes the caller gives. */
import { NumberReader } from './numberRecognition.ts';
import { createSession, type Provider, type Session } from './onnx.ts';
import { StaffRelationModel } from './staffRelations.ts';
import { Staff2Score } from './transformer/staff2score.ts';

export type ModelName = 'segmentation' | 'encoder' | 'decoder' | 'staffRelations' | 'staffPieces' | 'numbers';
export const MODEL_NAMES: readonly ModelName[] = [
  'segmentation',
  'encoder',
  'decoder',
  'staffRelations',
  'staffPieces',
  'numbers',
];

export interface Models {
  segmentation: Session;
  staffRelations: StaffRelationModel;
  staffPieces: StaffRelationModel;
  staff2score: Staff2Score;
  numbers: NumberReader;
  /** Frees the sessions. */
  release(): Promise<void>;
}

/** Creates the sessions one after the other, so that only one model's bytes are being compiled at a time. */
export async function createModels(
  bytesOf: (name: ModelName) => Uint8Array | Promise<Uint8Array>,
  providers: Provider[] = ['wasm'],
): Promise<Models> {
  const sessions = {} as Record<ModelName, Session>;
  try {
    for (const name of MODEL_NAMES) sessions[name] = await createSession(await bytesOf(name), providers);
  } catch (error) {
    await Promise.all(Object.values(sessions).map((s) => s.release()));
    throw error;
  }
  return modelsFromSessions(sessions);
}

/** The models from sessions already made, one for each name. */
export function modelsFromSessions(sessions: Record<ModelName, Session>): Models {
  return {
    segmentation: sessions.segmentation,
    staffRelations: new StaffRelationModel(sessions.staffRelations),
    staffPieces: new StaffRelationModel(sessions.staffPieces),
    staff2score: new Staff2Score(sessions.encoder, sessions.decoder),
    numbers: new NumberReader(sessions.numbers),
    release: async () => {
      await Promise.all(Object.values(sessions).map((s) => s.release()));
    },
  };
}
