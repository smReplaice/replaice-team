import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';

export interface BeaconSendInput {
  to: string[];
  cc?: string[];
  subject: string;
  html: string;
  attachments?: { filename: string; contentType: string; url: string }[];
}

export interface BeaconSendResult {
  status: 'ACCEPTED' | 'SKIPPED' | 'FAILED' | 'FAILED_TRANSIENT';
  threadUuid?: string;
  providerMessageId?: string;
  error?: string;
  /** True for auth/invalid-payload errors — must not be retried. */
  permanent?: boolean;
}

/**
 * Single outbound email adapter: Beacon (https://beacon.replaice.co).
 * No other module may talk to Beacon directly. Enforces:
 *  - compliance CC (career@replaice.co) on every send
 *  - dev/staging recipient allowlist
 *  - timeout, transient/permanent failure classification
 *  - never logs or persists the API token
 */
@Injectable()
export class BeaconEmailProvider {
  private readonly logger = new Logger(BeaconEmailProvider.name);

  private get cfg() {
    return {
      url: process.env.BEACON_API_URL || 'https://beacon.replaice.co/api/v1/threads',
      token: process.env.BEACON_API_TOKEN || '',
      fromName: process.env.BEACON_FROM_NAME || 'Replaice-Team-HR',
      domainNumber: Number(process.env.BEACON_DOMAIN_NUMBER || 2),
      serviceName: process.env.BEACON_SERVICE_NAME || 'Replaice Team',
      timeoutMs: Number(process.env.BEACON_TIMEOUT_MS || 10000),
      ccAll: process.env.BEACON_CC_ALL || 'career@replaice.co',
    };
  }

  isConfigured(): boolean {
    return !!this.cfg.token;
  }

  /** Recipients for the compliance CC line (deduped, excludes primary recipients). */
  private complianceCc(to: string[], cc: string[] = []): string[] {
    const primary = new Set(to.map((t) => t.toLowerCase()));
    const out = new Set<string>();
    for (const addr of [...cc, this.cfg.ccAll]) {
      const a = (addr || '').trim().toLowerCase();
      if (a && !primary.has(a)) out.add(a);
    }
    return [...out];
  }

  async send(input: BeaconSendInput): Promise<BeaconSendResult> {
    const cfg = this.cfg;
    if (!cfg.token) {
      return { status: 'SKIPPED', error: 'BEACON_NOT_CONFIGURED' };
    }

    const to = input.to.map((t) => t.trim()).filter(Boolean);
    if (!to.length) return { status: 'SKIPPED', error: 'NO_RECIPIENTS' };

    // Dev/staging guard: EMAIL_TEST_ALLOWLIST restricts real sends
    const allowlist = (process.env.EMAIL_TEST_ALLOWLIST || '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
    if (allowlist.length && !to.every((t) => allowlist.includes(t.toLowerCase()))) {
      return { status: 'SKIPPED', error: 'RECIPIENT_NOT_IN_TEST_ALLOWLIST' };
    }

    const threadUuid = randomUUID();
    const body = {
      to,
      cc: this.complianceCc(to, input.cc),
      domain_number: cfg.domainNumber,
      from_name: cfg.fromName,
      service_name: cfg.serviceName,
      subject: input.subject,
      html: input.html,
      // per Beacon docs: is_new starts a fresh thread; is_reply marks a reply.
      // Both are required and are NOT interchangeable — always explicit.
      is_new: 'true',
      is_reply: 'false',
      uuid: threadUuid,
      ...(input.attachments?.length
        ? {
            attachments: input.attachments.map((a) => ({
              contentId: '',
              contentType: a.contentType,
              filename: a.filename,
              inlineContentId: '',
              // short-lived signed URL — Beacon fetches it; never a permanent public link
              path: a.url,
            })),
          }
        : {}),
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
    try {
      const res = await fetch(cfg.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-BEACON-TOKEN': cfg.token,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (res.ok) {
        // HTTP 2xx = Beacon accepted the thread. NOT proof of final delivery —
        // only mark ACCEPTED; providerMessageId only if Beacon returns one.
        let providerMessageId: string | undefined;
        try {
          const json: any = await res.json();
          providerMessageId =
            json?.id || json?.messageId || json?.data?.id || json?.thread?.id || undefined;
        } catch {
          /* non-JSON 2xx body — treat as accepted without a message id */
        }
        this.logger.log(`Beacon accepted thread ${threadUuid} → ${to.join(', ')}`);
        return { status: 'ACCEPTED', threadUuid, providerMessageId };
      }

      const errText = (await res.text().catch(() => '')).slice(0, 300);
      if (res.status === 401 || res.status === 403) {
        return { status: 'FAILED', permanent: true, error: `BEACON_AUTH_${res.status}` };
      }
      if (res.status === 400 || res.status === 422) {
        return { status: 'FAILED', permanent: true, error: `BEACON_INVALID_PAYLOAD_${res.status}: ${errText}` };
      }
      // 429 / 5xx — transient
      return { status: 'FAILED_TRANSIENT', error: `BEACON_HTTP_${res.status}: ${errText}` };
    } catch (err: any) {
      const aborted = err?.name === 'AbortError';
      return {
        status: 'FAILED_TRANSIENT',
        error: aborted ? 'BEACON_TIMEOUT' : `BEACON_NETWORK: ${String(err?.message || err).slice(0, 200)}`,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
