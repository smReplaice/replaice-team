import { Injectable, Logger } from '@nestjs/common';

/**
 * AI writing assistant for recognition messages (DeepSeek when configured).
 * Deterministic fallback suggestions when no API key is set — no fake AI.
 * The AI never touches points, rankings, or recognition records.
 */
@Injectable()
export class VibesAiService {
  private readonly logger = new Logger(VibesAiService.name);

  async suggestMessage(context: { recipientName: string; theme: string; note?: string }): Promise<{ source: 'deepseek' | 'fallback'; suggestions: string[] }> {
    const key = process.env.DEEPSEEK_API_KEY;
    if (key) {
      try {
        const res = await fetch('https://api.deepseek.com/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
          body: JSON.stringify({
            model: 'deepseek-chat',
            messages: [
              {
                role: 'system',
                content:
                  'You write warm, specific, short workplace recognition messages (1-2 sentences). Never invent achievements; use only the details provided. No hashtags, no emoji spam (max one emoji).',
              },
              {
                role: 'user',
                content: `Write a ${context.theme} recognition message to ${context.recipientName}. Context: ${context.note || 'general great work'}. Provide exactly 3 options separated by "||".`,
              },
            ],
            temperature: 0.8,
            max_tokens: 300,
          }),
          signal: AbortSignal.timeout(12_000),
        });
        if (res.ok) {
          const json: any = await res.json();
          const text = json?.choices?.[0]?.message?.content || '';
          const parts = text.split('||').map((s: string) => s.trim()).filter((s: string) => s.length > 15);
          if (parts.length) return { source: 'deepseek', suggestions: parts.slice(0, 3) };
        } else {
          this.logger.warn(`DeepSeek HTTP ${res.status}`);
        }
      } catch (e: any) {
        this.logger.warn(`DeepSeek unavailable: ${e?.message}`);
      }
    }
    return { source: 'fallback', suggestions: this.fallbacks(context) };
  }

  private fallbacks({ recipientName, note }: { recipientName: string; theme: string; note?: string }) {
    const first = recipientName.split(' ')[0];
    const why = note ? ` ${note}` : '';
    return [
      `${first}, thank you for stepping up when it mattered${why ? ` — ${note}` : ''}. The team is stronger because of you. 🙌`,
      `Huge shout-out to ${first}! Your willingness to help and follow through made a real difference this week.`,
      `${first}'s consistency and care for the team deserve the spotlight. Thank you for setting the standard! ✨`,
    ];
  }
}
