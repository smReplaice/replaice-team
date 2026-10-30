import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'daily_motivations', timestamps: true })
export class DailyMotivation {
  @Prop({ required: true, unique: true }) localDate: string; // YYYY-MM-DD (Asia/Kolkata)
  @Prop({ default: 'Asia/Kolkata' }) timezone: string;
  @Prop({ required: true }) text: string;
  @Prop() model?: string;
}
export type DailyMotivationDocument = HydratedDocument<DailyMotivation>;
export const DailyMotivationSchema = SchemaFactory.createForClass(DailyMotivation);

const FALLBACKS = [
  'Great teams are not built by big moments alone. They are built by people showing up for each other.',
  'One thoughtful message can turn an ordinary workday into someone\'s best day.',
  'Your next big win could start with helping someone else succeed.',
  'Small wins, big energy — celebrate the people who make them happen.',
  'Recognition costs nothing to give and means everything to receive.',
  'The best teams cheer the loudest for each other, not just for themselves.',
];

/**
 * One company-wide motivational thought per calendar day, shared by all
 * employees. Cached in MongoDB (unique localDate) so there is exactly one
 * LLM call per day regardless of page refreshes. Separate from the
 * personalized per-employee daily greeting.
 */
@Injectable()
export class DailyMotivationService {
  private readonly logger = new Logger(DailyMotivationService.name);

  constructor(
    @InjectModel(DailyMotivation.name) private thoughts: Model<DailyMotivationDocument>,
  ) {}

  private localDate(): string {
    return new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  }

  async getToday(): Promise<{ localDate: string; text: string; model: string }> {
    const localDate = this.localDate();
    const existing = await this.thoughts.findOne({ localDate }).lean();
    if (existing) {
      return { localDate, text: (existing as any).text, model: (existing as any).model || 'fallback' };
    }

    // atomic insert-if-absent: only the first requester generates
    const lock = await this.thoughts
      .findOneAndUpdate(
        { localDate },
        { $setOnInsert: { localDate, timezone: 'Asia/Kolkata', text: '…', model: 'pending' } },
        { upsert: true, new: true },
      )
      .catch((e: any) => (e?.code === 11000 ? null : Promise.reject(e)));
    if (!lock) {
      const raced = await this.thoughts.findOne({ localDate }).lean();
      return { localDate, text: (raced as any)?.text || FALLBACKS[0], model: 'shared' };
    }
    if ((lock as any).model !== 'pending') {
      return { localDate, text: (lock as any).text, model: (lock as any).model };
    }

    const text = await this.generate();
    const model = process.env.DEEPSEEK_API_KEY ? process.env.DEEPSEEK_MODEL || 'deepseek-chat' : 'fallback';
    await this.thoughts.updateOne({ localDate }, { $set: { text, model } });
    return { localDate, text, model };
  }

  private async generate(): Promise<string> {
    if (!process.env.DEEPSEEK_API_KEY) return this.pickFallback([]);
    try {
      const recent = await this.thoughts
        .find({})
        .sort({ localDate: -1 })
        .limit(60)
        .select('text')
        .lean();
      const avoid = (recent as any[]).map((r) => r.text).slice(0, 10);
      const res = await fetch(
        `${process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com'}/chat/completions`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${process.env.DEEPSEEK_API_KEY}`,
          },
          body: JSON.stringify({
            model: process.env.DEEPSEEK_MODEL || 'deepseek-chat',
            messages: [
              {
                role: 'system',
                content:
                  'You write ONE short company-wide motivational thought about teamwork and recognition for a workplace app. 15-30 words, warm, original, no famous quotes, no attribution, no emoji, no hashtags. Plain text only.',
              },
              {
                role: 'user',
                content: `Write today's thought. Avoid repeating any of these recent ones: ${JSON.stringify(avoid)}`,
              },
            ],
            temperature: 0.9,
            max_tokens: 80,
          }),
          signal: AbortSignal.timeout(12_000),
        },
      );
      if (res.ok) {
        const json: any = await res.json();
        const text = String(json?.choices?.[0]?.message?.content || '').trim().replace(/^["']|["']$/g, '');
        if (text.length >= 15 && text.length <= 220) return text;
      }
    } catch (e: any) {
      this.logger.warn(`motivation generation failed: ${e?.message} — using fallback`);
    }
    return this.pickFallback([]);
  }

  private async pickFallback(_unused: any[]): Promise<string> {
    const recent = await this.thoughts.find({}).sort({ localDate: -1 }).limit(10).select('text').lean();
    const used = new Set((recent as any[]).map((r) => r.text));
    const fresh = FALLBACKS.filter((f) => !used.has(f));
    const pool = fresh.length ? fresh : FALLBACKS;
    return pool[new Date().getDate() % pool.length];
  }
}
