/**
 * Whisper, off the main thread. Audio arrives as 16 kHz mono PCM and never
 * leaves this worker: the only network traffic is fetching the model itself.
 *
 * Reached only through `new Worker(...)`, so neither this nor the ONNX runtime
 * behind it weighs on opening the editor. → D-012
 */
import {
  AutoProcessor, AutoTokenizer, AutomaticSpeechRecognitionPipeline, LogitsProcessor,
  LogitsProcessorList, WhisperForConditionalGeneration, env, type ProgressInfo, type Tensor,
} from "@huggingface/transformers";
import runtimeUrl from "onnxruntime-web/ort-wasm-simd-threaded.mjs?url";
import runtimeWasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import type { TranscribeReply, TranscribeRequest } from "../editor/ai/transcribeProtocol";

// The library would otherwise fetch its runtime from a public CDN.
env.backends.onnx.wasm!.wasmPaths = { mjs: runtimeUrl, wasm: runtimeWasmUrl };
env.allowLocalModels = false;

/** Pinned: a re-uploaded model must not change captions under a shipped app. */
const MODEL = "onnx-community/whisper-base_timestamped";
const MODEL_REVISION = "608c49e61301901684bc36cac8f74b95ff6b5a8e";

// Whatever revision it is given, the library's tokenizer loader first asks the
// network whether "main" has a tokenizer. The pinned revision does, so say so
// here: that one probe stopped captions working offline with everything cached.
env.fetch = async (url: string | URL, init?: RequestInit) =>
  String(url).includes(`${MODEL}/resolve/main/`) && new Headers(init?.headers).has("range")
    ? new Response(null, { status: 206, headers: { "content-range": "bytes 0-0/1" } })
    : fetch(url, init);

const post = (reply: TranscribeReply) => self.postMessage(reply);

/** Encoder + decoder at the pinned revision; everything else is a rounding error. */
const MODEL_BYTES = 77_000_000;

/**
 * Not the library's `pipeline()`: that looks its file list up on the network on
 * every run, at the unpinned "main" revision, so it can never work offline. → INV-CAPTION-006
 */
async function createModel(): Promise<AutomaticSpeechRecognitionPipeline> {
  const loaded = new Map<string, number>();
  const options = {
    revision: MODEL_REVISION,
    progress_callback: (e: ProgressInfo) => {
      if (e.status !== "progress") return;
      loaded.set(e.file, e.loaded);
      const bytes = [...loaded.values()].reduce((n, x) => n + x, 0);
      post({ type: "loading", ratio: Math.min(1, bytes / MODEL_BYTES) });
    },
  };
  const [model, tokenizer, processor] = await Promise.all([
    // int8 on the CPU: ~2.5 s per window, with word timings checked against
    // known speech. WebGPU needs a runtime twice the size. → D-012
    WhisperForConditionalGeneration.from_pretrained(MODEL, { ...options, device: "wasm", dtype: "q8" }),
    AutoTokenizer.from_pretrained(MODEL, options),
    AutoProcessor.from_pretrained(MODEL, options),
  ]);
  return new AutomaticSpeechRecognitionPipeline({ task: "automatic-speech-recognition", model, tokenizer, processor });
}

const LOAD_ATTEMPTS = 3;
let model: AutomaticSpeechRecognitionPipeline | null = null;

/** The library gives up on the first dropped connection, which an 80 MB download
 *  over wifi does hit. Files that finished are cached, so trying again resumes. */
async function loadModel(): Promise<AutomaticSpeechRecognitionPipeline> {
  for (let attempt = 1; !model; attempt++) {
    try {
      model = await createModel();
    } catch (err) {
      if (attempt >= LOAD_ATTEMPTS || !navigator.onLine) throw err;
      await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
    }
  }
  return model;
}

/** Leaves only the language tokens standing, so the next token IS the language. */
class OnlyLanguages extends LogitsProcessor {
  constructor(private readonly ids: number[]) { super(); }
  _call(_inputIds: bigint[][], logits: Tensor): Tensor {
    const scores = logits.data as Float32Array;
    const kept = this.ids.map((id) => scores[id]);
    scores.fill(-Infinity);
    this.ids.forEach((id, i) => { scores[id] = kept[i]; });
    return logits;
  }
}

/** What the library leaves untyped on a Whisper model. */
interface WhisperInternals {
  generation_config: { lang_to_id: Record<string, number>; decoder_start_token_id: number };
  generate(options: Record<string, unknown>): Promise<Tensor>;
}

interface TimedChunk { text: string; timestamp: [number, number | null] }

/** Given no language the library assumes English, and "transcribes" German into
 *  nonsense. Whisper's own first token says which language it hears. */
async function detectLanguage(asr: AutomaticSpeechRecognitionPipeline, pcm: Float32Array): Promise<string> {
  const whisper = asr.model as unknown as WhisperInternals;
  const { lang_to_id, decoder_start_token_id } = whisper.generation_config;
  const { input_features } = await asr.processor!(pcm);
  const only = new LogitsProcessorList();
  only.push(new OnlyLanguages(Object.values(lang_to_id)));
  const out = await whisper.generate({
    inputs: input_features,
    decoder_input_ids: [decoder_start_token_id],
    logits_processor: only,
    max_new_tokens: 1,
  });
  const id = Number(out.tolist()[0].at(-1));
  const token = Object.keys(lang_to_id).find((t) => lang_to_id[t] === id);
  return token?.slice(2, -2) ?? "en"; // "<|de|>" → "de"
}

self.onmessage = async ({ data }: MessageEvent<TranscribeRequest>) => {
  const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
  let asr: AutomaticSpeechRecognitionPipeline;
  try {
    asr = await loadModel();
  } catch (err) {
    post({ type: "error", code: "model-unavailable", message: message(err) });
    return;
  }
  post({ type: "ready" });
  try {
    const language = data.language ?? (await detectLanguage(asr, data.pcm));
    const out = await asr(data.pcm, { return_timestamps: "word", language });
    const { chunks = [] } = (Array.isArray(out) ? out[0] : out) as { chunks?: TimedChunk[] };
    post({
      type: "result",
      language,
      words: chunks.map(({ text, timestamp: [startS, endS] }) => ({ text, startS, endS: endS ?? startS })),
    });
  } catch (err) {
    post({ type: "error", code: "failed", message: message(err) });
  }
};
