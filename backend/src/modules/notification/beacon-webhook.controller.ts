import { Controller, Post, Body, Headers, HttpCode } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { EmailDelivery, EmailDeliveryDocument } from './notification.schema';

@ApiTags('webhooks')
@Controller('webhooks')
export class BeaconWebhookController {
  private readonly logger = new Logger(BeaconWebhookController.name);

  constructor(
    @InjectModel(EmailDelivery.name) private deliveries: Model<EmailDeliveryDocument>,
  ) {}

  /**
   * Beacon delivery event receiver.
   * Beacon POSTs delivery events here after Resend processes emails.
   * Events: email.sent, email.delivered, email.opened, email.bounced, email.failed
   * Authenticated via X-BEACON-WEBHOOK-Secret header.
   */
  @Public()
  @Post('beacon')
  @HttpCode(200)
  async receive(
    @Headers('x-beacon-webhook-secret') secret: string,
    @Body() event: {
      uuid: string;
      service_name: string;
      event_type: string;
      email_id?: string;
      message_id?: string;
      data?: any;
    },
  ) {
    const expected = process.env.BEACON_WEBHOOK_SECRET;
    if (expected && secret !== expected) {
      this.logger.warn(`Beacon webhook rejected: invalid secret`);
      return { status: 'rejected' };
    }

    this.logger.log(`Beacon event: ${event.event_type} | uuid=${event.uuid} | service=${event.service_name}`);

    // Update delivery record by thread uuid (fire-and-forget)
    if (event.uuid) {
      this.deliveries
        .updateOne(
          { beaconThreadUuid: event.uuid },
          {
            $set: {
              providerMessageId: event.email_id || event.message_id,
              // Map Beacon event types to our delivery status
              ...(event.event_type === 'email.delivered' ? { status: 'ACCEPTED', sentAt: new Date() } : {}),
              ...(event.event_type === 'email.bounced' ? { status: 'FAILED', errorCode: 'BOUNCED' } : {}),
              ...(event.event_type === 'email.failed' ? { status: 'FAILED', errorCode: event.data?.error || 'FAILED' } : {}),
            },
          },
        )
        .exec()
        .catch(() => undefined);
    }

    return { status: 'ok' };
  }
}
