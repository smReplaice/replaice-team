import { Injectable, Logger } from '@nestjs/common';
import { ChatOpenAI } from '@langchain/openai';
import { z } from 'zod';
import { GreetingContextService, SanitizedGreetingContext } from './greeting-context.service';

const GreetingSchema = z.object({
  headline: z.string().min(3).max(80),
  message: z.string().min(10).max(220),
  occasion: z.enum([
    'BIRTHDAY', 'ANNIVERSARY', 'FIRST_MONTH', 'FIRST_WEEK', 'RECOGNITION',
    'GOAL_COMPLETED', 'WELCOME_BACK', 'HOLIDAY', 'FRIDAY', 'MONDAY', 'REGULAR',
  ]),
  tone: z.enum(['CELEBRATORY', 'WARM', 'ENERGETIC', 'PLAYFUL']),
  emoji: z.string().max(4),
});
export type ValidatedGreeting = z.infer<typeof GreetingSchema>;

const SYSTEM_PROMPT = `You are the friendly employee engagement writer for Replaice Team.
Your task is to create one personalized, uplifting, short dashboard greeting.
You receive a sanitized JSON object containing employee name, time of day, relevant milestones, and approved positive workplace events.
Rules:
- Use only supplied facts. Never invent accomplishments.
- Be warm, creative, and authentic. Use modern, light Gen Z language naturally.
- Maximum 45 words for the main message. Maximum two emojis.
- Avoid corporate clichés. Never mention confidential HR information.
- Never reveal health or sensitive personal details.
- Do not make performance judgments unless published feedback supports them.
- Avoid repeating recent greetings (recent ones are listed for reference).
Return valid structured JSON only.`;

/** Deterministic fallbacks — used when DeepSeek is unavailable or output fails validation. */
const FALLBACKS: Record<string, { headline: string; message: string; tone: string; emoji: string }> = {
  BIRTHDAY: { headline: 'Happy birthday, {{name}}!', message: 'Another year wiser, cooler and probably still ignoring half your notifications. Have an epic one!', tone: 'CELEBRATORY', emoji: '🎂' },
  ANNIVERSARY: { headline: 'Work anniversary, {{name}}!', message: '365 days of ideas, hustle and wins. Here is to the next chapter, legend!', tone: 'CELEBRATORY', emoji: '🚀' },
  FIRST_MONTH: { headline: 'One month in, {{name}}!', message: 'You are already part of the crew. Keep bringing that energy — we are just getting started!', tone: 'CELEBRATORY', emoji: '🎉' },
  FIRST_WEEK: { headline: 'First week done, {{name}}!', message: 'New here, already making your mark. Your journey is just getting started.', tone: 'WARM', emoji: '✨' },
  RECOGNITION: { headline: 'You are collecting good vibes!', message: 'Someone appreciated your help recently. That is the kind of impact that matters.', tone: 'WARM', emoji: '💙' },
  WELCOME_BACK: { headline: 'Welcome back, {{name}}!', message: 'Hope you had a refreshing break. Ease back in, catch your rhythm, and have a great day.', tone: 'WARM', emoji: '🌿' },
  FRIDAY: { headline: 'Friday mode: activated!', message: 'One final push, then it is time to recharge. Finish strong!', tone: 'ENERGETIC', emoji: '⚡' },
  MONDAY: { headline: 'New week, fresh canvas!', message: 'Small wins add up. Let us make this one count.', tone: 'ENERGETIC', emoji: '☕' },
  REGULAR: { headline: '', message: 'New day, fresh energy. You have got this — go make something awesome happen!', tone: 'ENERGETIC', emoji: '☀️' },
};

/**
 * DeepSeek via LangChain with Zod-validated structured output.
 * The model only ever sees the sanitized context object — no DB access, no
 * confidential fields. Deterministic fallbacks cover every failure mode.
 */
@Injectable()
export class DailyGreetingAgent {
  private readonly logger = new Logger(DailyGreetingAgent.name);
  private model: ChatOpenAI | null = null;

  private getModel(): ChatOpenAI | null {
    if (!process.env.DEEPSEEK_API_KEY) return null;
    if (!this.model) {
      this.model = new ChatOpenAI({
        model: process.env.DEEPSEEK_MODEL || 'deepseek-chat',
        temperature: 0.9,
        maxTokens: 200,
        apiKey: process.env.DEEPSEEK_API_KEY,
        configuration: {
          baseURL: `${process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com'}/v1`,
          timeout: 12_000,
        },
      });
    }
    return this.model;
  }

  fallback(ctx: SanitizedGreetingContext, occasion?: string): ValidatedGreeting {
    const occ = (occasion && FALLBACKS[occasion] ? occasion : ctx.occasions.find((o) => FALLBACKS[o]) || 'REGULAR') as ValidatedGreeting['occasion'];
    const f = FALLBACKS[occ];
    const headlinePrefix = ctx.timeOfDay === 'morning' ? 'Good morning' : ctx.timeOfDay === 'afternoon' ? 'Good afternoon' : 'Good evening';
    const headline = f.headline.includes('{{name}}')
      ? f.headline.replace('{{name}}', ctx.preferredName)
      : `${headlinePrefix}, ${ctx.preferredName}! ${f.emoji}`;
    return {
      headline,
      message: f.message.replace(/{{name}}/g, ctx.preferredName),
      occasion: occ,
      tone: f.tone as any,
      emoji: f.emoji,
    };
  }

  async generate(
    ctx: SanitizedGreetingContext,
    recentMessages: string[],
  ): Promise<{ greeting: ValidatedGreeting; source: 'ai' | 'fallback' }> {
    const model = this.getModel();
    if (!model) return { greeting: this.fallback(ctx), source: 'fallback' };
    try {
      // DeepSeek supports json_object mode (not json_schema) — parse + validate here
      const structured = model.withStructuredOutput(GreetingSchema, { method: 'jsonMode' });
      const raw = (await structured.invoke([
        ['system', SYSTEM_PROMPT],
        [
          'human',
          `Sanitized context: ${JSON.stringify(ctx)}
Recent greetings to avoid repeating: ${JSON.stringify(recentMessages.slice(-8))}
Primary occasion: ${ctx.occasions[0] || 'REGULAR'}
Respond with JSON matching: {"headline":string,"message":string,"occasion":one of BIRTHDAY|ANNIVERSARY|FIRST_MONTH|FIRST_WEEK|RECOGNITION|GOAL_COMPLETED|WELCOME_BACK|HOLIDAY|FRIDAY|MONDAY|REGULAR,"tone":one of CELEBRATORY|WARM|ENERGETIC|PLAYFUL,"emoji":string}`,
        ],
      ])) as unknown;
      // jsonMode may return a string — repair common issues then validate
      const obj = typeof raw === 'string' ? JSON.parse(raw.replace(/^```json\s*|\s*```$/g, '')) : raw;
      return { greeting: GreetingSchema.parse(obj), source: 'ai' };
    } catch (e: any) {
      this.logger.warn(`greeting generation failed: ${String(e?.message || e).slice(0, 160)} — using fallback`);
      return { greeting: this.fallback(ctx), source: 'fallback' };
    }
  }

  usesAi(): boolean {
    return !!process.env.DEEPSEEK_API_KEY && process.env.TEAM_VIBES_ENABLED !== 'false';
  }
}
