/**
 * Shared Remote contract for the selection translator.
 *
 * The Host face registers this descriptor through `./typert`, so the Gateway
 * knows the endpoint and dispatches it to the `selectionTranslate` service.
 * The Client face mounts the same descriptor with `remote.$mount` before it
 * offers any UI, so a hover can call the endpoint over the normal wire.
 *
 * The payload is plain JSON in both directions, so the codecs are lossless
 * passthroughs: they carry the type symbol and JSON Schema that introspection
 * and projection need, without a parser of their own.
 */

export const PACKAGE_NAME = 'dsh-hover-translate';
export const SERVICE_KEY = 'selectionTranslate';
export const ENDPOINT = 'selectionTranslate/translate';
export const DESCRIPTOR_ID = `${PACKAGE_NAME}#${ENDPOINT}`;

/** Destination languages the UI offers, with the wording the model receives. */
export const LANGUAGE_NAMES = Object.freeze({
  zh: 'Simplified Chinese (简体中文)',
  en: 'English',
  de: 'German (Deutsch)',
  fr: 'French (Français)',
  ru: 'Russian (Русский)',
});

export const DEFAULT_LANGUAGE = 'zh';

/** Normalize any caller value to a supported language id. */
export function normalizeLanguage(value) {
  return typeof value === 'string' && Object.hasOwn(LANGUAGE_NAMES, value) ? value : DEFAULT_LANGUAGE;
}

const REQUEST_SCHEMA = {
  type: 'object',
  properties: {
    text: { type: 'string', description: 'Exact selected text to translate.' },
    targetLanguage: {
      type: 'string',
      enum: Object.keys(LANGUAGE_NAMES),
      description: 'Destination language id. Unknown values fall back to zh.',
    },
    sessionId: {
      type: 'string',
      description: 'Session whose current model performs the translation.',
    },
  },
  required: ['text'],
  additionalProperties: true,
};

/**
 * Build a strict codec that passes JSON through unchanged.
 * @param typeSymbol - generated type identity reported by introspection.
 * @param jsonSchema - projection used by schema viewers and tool surfaces.
 * @returns a strict codec with a `create()` schema factory.
 */
function passthroughCodec(typeSymbol, jsonSchema) {
  const schema = {
    parse(value) {
      return value;
    },
    safeParse(value) {
      return { success: true, data: value };
    },
    optional() {
      return schema;
    },
    nonoptional() {
      return schema;
    },
    readonly() {
      return schema;
    },
  };
  return {
    mode: 'strict',
    typeSymbol,
    create: () => schema,
    jsonSchema,
  };
}

const TEXT_SCHEMA = {
  parse(value) {
    return value;
  },
  safeParse(value) {
    return { success: true, data: value };
  },
  optional() {
    return this;
  },
  nonoptional() {
    return this;
  },
};

/** The one endpoint this bundle contributes. */
export const TRANSLATION_DESCRIPTOR = Object.freeze({
  id: DESCRIPTOR_ID,
  service: SERVICE_KEY,
  namespace: SERVICE_KEY,
  method: 'translate',
  description: "Translate one displayed fragment with the Session's own current model.",
  invocation: { kind: 'direct' },
  parameters: [
    {
      name: 'request',
      wire: 'request',
      description: 'selected text, destination language and the requesting Session.',
      source: 'json',
      codec: passthroughCodec(`${PACKAGE_NAME}#TranslationRequest`, REQUEST_SCHEMA),
      strictCodec: passthroughCodec(`${PACKAGE_NAME}#TranslationRequest`, REQUEST_SCHEMA),
    },
  ],
  cancellation: { parameter: 'signal' },
  result: {
    mode: 'strict',
    typeSymbol: `${PACKAGE_NAME}#TranslatedText`,
    create: () => TEXT_SCHEMA,
    description: 'translated plain text.',
    jsonSchema: { type: 'string' },
  },
});
