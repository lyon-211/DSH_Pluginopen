// Authored strict reflection: the descriptor is declared by hand (see
// ./descriptor.js), so the loader needs no generated artifact and no parser.
import { LANGUAGE_NAMES, PACKAGE_NAME, SERVICE_KEY, TRANSLATION_DESCRIPTOR } from './descriptor.js';

export const TYPERT = {
  package: PACKAGE_NAME,
  face: 'host',
  schemas: [],
  invocations: [TRANSLATION_DESCRIPTOR],
  model: {
    services: [{
      key: SERVICE_KEY,
      exportName: 'SelectionTranslationService',
      description: "Translate one displayed fragment with the Session's own current model; no fixed model, vendor or credential is involved.",
      summary: 'Selection translation with the current Session model',
      tags: [],
      members: [{
        kind: 'method',
        name: 'translate',
        signature: 'translate(request: TranslationRequest, signal?: AbortSignal): Promise<string>',
        summary: 'Translate one fragment into a chosen destination language.',
      }],
      types: [
        {
          name: 'TranslationRequest',
          declaration: 'export interface TranslationRequest {\n    readonly text: string;\n    readonly targetLanguage?: \'zh\' | \'en\' | \'de\' | \'fr\' | \'ru\';\n    readonly sessionId?: string;\n}',
        },
        {
          name: 'TranslatedText',
          declaration: 'export type TranslatedText = string;',
        },
        {
          name: 'TargetLanguage',
          declaration: `export type TargetLanguage = ${Object.keys(LANGUAGE_NAMES).map((id) => `'${id}'`).join(' | ')};`,
        },
      ],
    }],
    events: [],
    objects: [],
  },
};

export default TYPERT;
