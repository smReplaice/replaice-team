import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Cron } from '@nestjs/schedule';
import { Model } from 'mongoose';
import { DailyGreeting, DailyGreetingDocument } from './daily-greeting.schema';
import { GreetingContextService } from './greeting-context.service';
import { DailyGreetingAgent } from './daily-greeting-agent';
import { EmployeesService } from '../employees/employees.service';
import { EmailQueueService } from '../notification/email-queue.service';
import { VibesRecognitionService } from './vibes-recognition.service';
import { NotificationService } from '../notification/notification.service';

const IST = 'Asia/Kolkata';

/**
 * One greeting per employee per local calendar day, generated once and cached.
 * Uses an atomic findOneAndUpdate($setOnInsert) as the generation lock — the
 * first request to create the day's doc generates; everyone else reads it.
 */
@Injectable()
export class DailyGreetingService {
  private readonly logger = new Logger(DailyGreetingService.name);

  constructor(
    @InjectModel(DailyGreeting.name) private greetings: Model<DailyGreetingDocument>,
    private context: GreetingContextService,
    private agent: DailyGreetingAgent,
    private employees: EmployeesService,
    private queue: EmailQueueService,
    private recognition: VibesRecognitionService,
    private notifySvc: NotificationService,
  ) {}

  private localDateKey(): string {
    return new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  }

  async getToday(employeeId: string) {
    if (!employeeId) return null;
    const localDate = this.localDateKey();

    // fast path: already generated today
    const existing = await this.greetings.findOne({ employeeId, localDate }).lean();
    if (existing && existing.generationStatus === 'READY') return this.shape(existing);

    // generation lock: atomic insert-if-absent; only the winner generates
    const lock = await this.greetings.findOneAndUpdate(
      { employeeId, localDate },
      { $setOnInsert: { employeeId, localDate, timezone: IST, generationStatus: 'GENERATING', contextVersion: 1 } },
      { upsert: true, new: true },
    ).catch((e: any) => {
      // duplicate key on a concurrent insert → someone else is generating
      if (e?.code === 11000) return null;
      throw e;
    });
    if (!lock) {
      // loser of the race: wait briefly for the winner, then read
      await new Promise((r) => setTimeout(r, 1500));
      const doc = await this.greetings.findOne({ employeeId, localDate }).lean();
      return doc ? this.shape(doc) : this.shapeFallback(employeeId, localDate);
    }
    if (lock.generationStatus === 'READY') return this.shape(lock);

    const [ctx, recent] = await Promise.all([
      this.context.buildContext(employeeId),
      this.greetings
        .find({ employeeId, generationStatus: 'READY' })
        .sort({ createdAt: -1 })
        .limit(14)
        .select('message')
        .lean(),
    ]);
    const { greeting, source } = await this.agent.generate(ctx, recent.map((r: any) => r.message));

    const updated = await this.greetings.findOneAndUpdate(
      { employeeId, localDate },
      {
        $set: {
          headline: greeting.headline,
          message: greeting.message,
          occasion: greeting.occasion,
          tone: greeting.tone,
          emoji: greeting.emoji,
          model: source === 'ai' ? process.env.DEEPSEEK_MODEL || 'deepseek-chat' : 'fallback',
          generationStatus: 'READY',
        },
      },
      { new: true },
    );
    return this.shape(updated);
  }

  private shapeFallback(employeeId: string, localDate: string) {
    return { employeeId, localDate, generationStatus: 'GENERATING', occasion: 'REGULAR' };
  }

  async history(employeeId: string, limit = 30) {
    const rows = await this.greetings
      .find({ employeeId, generationStatus: 'READY' })
      .sort({ localDate: -1 })
      .limit(limit)
      .lean();
    return rows.map((r: any) => ({ ...r, id: String(r._id) }));
  }

  private shape(doc: any) {
    return {
      id: String(doc._id),
      employeeId: doc.employeeId,
      localDate: doc.localDate,
      headline: doc.headline,
      message: doc.message,
      occasion: doc.occasion,
      tone: doc.tone,
      emoji: doc.emoji,
      model: doc.model,
      generationStatus: doc.generationStatus,
    };
  }

  /** Daily birthday / work-anniversary celebrations (respects opt-in prefs). */
  @Cron('20 0 * * *') // 05:50 IST
  async celebrationNotifications() {
    const today = this.localDateKey().slice(5, 10);
    const employees = await this.employees.list({ status: { $ne: 'EXITED' } }, 'fullName userId dob joiningDate');
    for (const e of employees as any[]) {
      const prefs = await this.context.getPreferences(String(e._id));
      if (!e.userId) continue;
      const dob = e.dob ? new Date(e.dob).toISOString().slice(5, 10) : null;
      const joined = e.joiningDate ? new Date(e.joiningDate).toISOString().slice(5, 10) : null;
      if (dob === today && prefs.showBirthdayGreeting) {
        if (prefs.shareBirthdayWithTeam) {
          const card = await this.recognition.publishCelebrationCard({
            recipientId: String(e._id),
            occasion: 'BIRTHDAY',
            message: `It is ${e.fullName.split(' ')[0]}'s birthday today! Drop a wish or a reaction below 🎂`,
            theme: 'YOU_CRUSHED_IT',
          });
          this.notifySvc.broadcastAll('vibes', { id: String(card._id), sender: 'Replaice Team', recipient: e.fullName, theme: 'YOU_CRUSHED_IT' });
        }
        await this.queue.emit('employee.birthday', `${String(e._id)}:${this.localDateKey()}`, [
          {
            kind: 'inApp',
            userId: String(e.userId),
            title: '🎂 Happy birthday!',
            message: 'The whole team is wishing you an amazing day. Enjoy it!',
            category: 'HR_UPDATES',
            actionUrl: '/',
            relatedEntityType: 'employee',
            relatedEntityId: String(e._id),
          },
        ]);
      }
      if (joined === today && prefs.showWorkAnniversary) {
        const years = new Date().getUTCFullYear() - new Date(e.joiningDate).getUTCFullYear();
        if (years > 0) {
          if (prefs.shareWorkAnniversaryWithTeam) {
            const card = await this.recognition.publishCelebrationCard({
              recipientId: String(e._id),
              occasion: 'ANNIVERSARY',
              message: `${e.fullName} completes ${years} year${years > 1 ? 's' : ''} at Replaice today! 🚀`,
              theme: 'ABSOLUTE_LEGEND',
            });
            this.notifySvc.broadcastAll('vibes', { id: String(card._id), sender: 'Replaice Team', recipient: e.fullName, theme: 'ABSOLUTE_LEGEND' });
          }
          await this.queue.emit('employee.work_anniversary', `${String(e._id)}:${this.localDateKey()}`, [
            {
              kind: 'inApp',
              userId: String(e.userId),
              title: `🚀 ${years} year${years > 1 ? 's' : ''} at Replaice!`,
              message: 'Thank you for every idea, every win. Here is to the next chapter!',
              category: 'HR_UPDATES',
              actionUrl: '/',
              relatedEntityType: 'employee',
              relatedEntityId: String(e._id),
            },
          ]);
        }
      }
    }
  }
}
