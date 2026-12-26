/**
 * Server-only model inventory and retirement policy.
 * OpenAI deprecations: https://developers.openai.com/api/docs/deprecations
 * 2027-01-14 text models -> gpt-6-luna; 2027-02-26 legacy STT -> gpt-transcribe.
 * No automatic fallback to a retired API model.
 */
import type OpenAI from 'openai';
import type { ResponseCreateParamsNonStreaming } from 'openai/resources/responses/responses';

export const OPENAI_TEXT_REPLACEMENT = 'gpt-6-luna';
export const OPENAI_TRANSCRIPTION_REPLACEMENT = 'gpt-transcribe';

const TEXT_ENV = {
  assistant: 'AI_MODEL',
  'website-chat': 'AI_MODEL',
  'whatsapp-auto-reply': 'AI_MODEL',
  'whatsapp-qr-auto-reply': 'AI_MODEL',
  'whatsapp-booking-extraction': 'AI_MODEL',
  'conversation-assist': 'AI_MODEL',
  'lead-analysis': 'AI_MODEL',
  'assistant-properties': 'AI_MODEL',
  'ai-agent': 'OPENAI_AI_AGENT_MODEL',
  'whatsapp-qr-insights': 'OPENAI_WHATSAPP_MODEL',
  'whatsapp-qr-draft': 'OPENAI_WHATSAPP_MODEL',
  'pipeline-score': 'OPENAI_PIPELINE_MODEL',
  'pipeline-analysis': 'OPENAI_PIPELINE_MODEL',
  'pipeline-prioritize': 'OPENAI_PIPELINE_MODEL',
  'pipeline-followup': 'OPENAI_PIPELINE_MODEL',
  charts: 'CHARTS_AI_MODEL',
} as const;
export type OpenAITextFeature = keyof typeof TEXT_ENV;
export type TranscriptionFeature = 'dev-inbox-transcription' | 'whatsapp-transcription';
type Env = Record<string, string | undefined>;
export interface ModelSelection {
  configuredModel: string;
  model: string;
  source: string;
  replaced: boolean;
}
const retiringText = /^gpt-(?:4o-mini|4o|4\.1-mini|4\.1)(?:-\d{4}-\d{2}-\d{2})?$/;
const retiringSTT = /^(?:whisper-1|gpt-4o-(?:mini-)?transcribe(?:-diarize)?(?:-\d{4}-\d{2}-\d{2})?)$/;
const fineTuneRetiring = /^ft:(gpt-(?:4o-mini|4o|4\.1-mini|4\.1)(?:-\d{4}-\d{2}-\d{2})?):/;
const validTextId = /^(?:gpt-[a-z0-9][a-z0-9._-]*|o[1-9][a-z0-9._-]*|chatgpt-[a-z0-9._-]+|ft:gpt-[a-z0-9._:-]+)$/;
const validSTTId = /^(?:gpt-[a-z0-9._-]*transcribe[a-z0-9._-]*|whisper-1)$/;

function choose(env: Env, keys: string[], replacement: string, isRetiring: RegExp, valid: RegExp): ModelSelection {
  const key = keys.find(k => !!env[k]?.trim());
  const configuredModel = key ? env[key]!.trim() : replacement;
  if (configuredModel.length > 160 || !valid.test(configuredModel))
    throw new Error('Invalid OpenAI model configuration (check model ID environment variable)');
  if (configuredModel.startsWith('ft:') && fineTuneRetiring.test(configuredModel))
    throw new Error('Retiring fine-tuned OpenAI model; explicitly configure and validate a replacement');
  const replaced = isRetiring.test(configuredModel);
  return { configuredModel, model: replaced ? replacement : configuredModel, source: key || 'default', replaced };
}

export function resolveOpenAIText(feature: OpenAITextFeature, env: Env = process.env): ModelSelection {
  const selection = choose(env, [TEXT_ENV[feature], 'OPENAI_TEXT_MODEL'], OPENAI_TEXT_REPLACEMENT, retiringText, validTextId);
  // Reject modality-specific IDs at the text endpoint, rather than falling back.
  if (/(?:transcribe|realtime|audio|tts|image|embedding|moderation)/.test(selection.model))
    throw new Error('Non-text OpenAI model configured for a text feature');
  return selection;
}

export function resolveOpenAITranscription(feature: TranscriptionFeature, env: Env = process.env): ModelSelection {
  return choose(env, [feature === 'dev-inbox-transcription' ? 'DEV_INBOX_TRANSCRIPTION_MODEL' : 'WHATSAPP_TRANSCRIPTION_MODEL', 'OPENAI_TRANSCRIPTION_MODEL'], OPENAI_TRANSCRIPTION_REPLACEMENT, retiringSTT, validSTTId);
}

export function openAIModelInventory(env: Env = process.env) {
  const result = (fn: () => ModelSelection) => {
    try { return fn(); } catch { return {error: 'Invalid or retiring fine-tuned model configuration'}; }
  };
  const provider = env.AI_PROVIDER?.trim() === 'anthropic' ? 'anthropic' : env.AI_PROVIDER?.trim() === 'openai' || !env.AI_PROVIDER?.trim() ? 'openai' : 'unsupported';
  const anthropicModel = (env.ANTHROPIC_MODEL || env.AI_MODEL || '').trim();
  return {
    assistantProvider: provider,
    text: Object.fromEntries((Object.keys(TEXT_ENV) as OpenAITextFeature[]).map(feature => [feature,
      TEXT_ENV[feature] === 'AI_MODEL' && provider !== 'openai'
        ? {provider, model: provider === 'anthropic' && /^claude[-a-zA-Z0-9._]{1,150}$/.test(anthropicModel) ? anthropicModel : null, source: env.ANTHROPIC_MODEL ? 'ANTHROPIC_MODEL' : 'AI_MODEL'}
        : result(() => resolveOpenAIText(feature, env))])),
    transcription: Object.fromEntries((['dev-inbox-transcription', 'whatsapp-transcription'] as const).map(feature => [feature, result(() => resolveOpenAITranscription(feature, env))])),
  };
}

export interface TextOptions { json?: boolean; maxOutputTokens?: number }
export function buildOpenAITextRequest(selection: ModelSelection, input: ResponseCreateParamsNonStreaming['input'], options: TextOptions = {}): ResponseCreateParamsNonStreaming {
  return {
    model: selection.model,
    input,
    stream: false,
    store: false,
    ...(selection.model === OPENAI_TEXT_REPLACEMENT || selection.model.startsWith(OPENAI_TEXT_REPLACEMENT + '-') ? { reasoning: { effort: 'none' as const } } : {}),
    ...(options.maxOutputTokens ? {max_output_tokens: options.maxOutputTokens} : {}),
    ...(options.json ? {text: {format: {type: 'json_object' as const}}} : {}),
  };
}

/** SDK output_text is a convenience getter; Axios receives the raw output array. */
export function extractOpenAIText(response: unknown): string {
  const r = response as {status?: string; output_text?: unknown; output?: Array<{type?:string; role?:string; content?: Array<{type?:string; text?:unknown}>}>};
  if (!r || (r.status && r.status !== 'completed')) throw new Error('OpenAI response was not completed');
  const content = Array.isArray(r.output) ? r.output.flatMap(item => item.type === 'message' && item.role === 'assistant' && Array.isArray(item.content) ? item.content : []) : [];
  if (content.some(item => item.type === 'refusal')) throw new Error('OpenAI returned a refusal');
  const output = typeof r.output_text === 'string' ? r.output_text : content.filter(item => item.type === 'output_text' && typeof item.text === 'string').map(item => item.text as string).join('');
  if (!output.trim()) throw new Error('OpenAI returned an empty response');
  return output;
}

/** Keep legacy token-accounting fields for consumers of the former Chat Completions adapter. */
export function legacyUsage(usage: any) {
  if (!usage) return undefined;
  return {...usage, prompt_tokens: usage.input_tokens ?? usage.prompt_tokens, completion_tokens: usage.output_tokens ?? usage.completion_tokens};
}

function safeMetadata(v: unknown) {
  return typeof v === 'string' && /^[a-zA-Z0-9_.:-]{1,160}$/.test(v) ? v : null;
}
export function logOpenAIModel(feature: OpenAITextFeature | TranscriptionFeature, selection: ModelSelection, responseModel?: unknown, outcome: 'requested'|'completed'|'failed' = 'requested', error?: unknown) {
  const e = error as any;
  // Never log prompts, credentials, transcripts, response bodies or customer IDs.
  console.info(JSON.stringify({event:'openai_model',feature,outcome,requested_model:selection.model,
    configured_model:selection.configuredModel,config_source:selection.source,replaced:selection.replaced,
    response_model:safeMetadata(responseModel),provider_status:typeof (e?.status ?? e?.response?.status)==='number' ? (e?.status ?? e?.response?.status) : null,
    provider_code:safeMetadata(e?.code ?? e?.response?.data?.error?.code)}));
}

export async function requestOpenAIText(client: OpenAI, feature: OpenAITextFeature, input: ResponseCreateParamsNonStreaming['input'], options: TextOptions = {}) {
  const selection = resolveOpenAIText(feature);
  logOpenAIModel(feature, selection);
  try {
    const response = await client.responses.create(buildOpenAITextRequest(selection, input, options));
    const output_text = extractOpenAIText(response);
    if (options.json) JSON.parse(output_text);
    logOpenAIModel(feature, selection, response.model, 'completed');
    return {output_text, usage: response.usage, model: response.model};
  } catch (error) {
    logOpenAIModel(feature, selection, undefined, 'failed', error);
    // A failed model call must not trigger an implicit model retry; callers retain existing non-model fallbacks.
    throw error;
  }
}
