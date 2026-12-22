import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport, Transporter } from 'nodemailer';

export interface EmailMessage {
  to: string[];
  subject: string;
  text: string;
  attachments?: { filename: string; content: string; contentType: string }[];
}

/** The mail server couldn't be reached or refused our sign-in: nothing is wrong with the message, so try later. */
export class EmailServerUnavailableError extends Error {}

const SERVER_PROBLEMS = new Set(['ECONNECTION', 'ECONNREFUSED', 'ETIMEDOUT', 'ESOCKET', 'EDNS', 'ETLS', 'EAUTH', 'ENOAUTH']);

/**
 * Sends email through any provider's SMTP server (SMTP_HOST, SMTP_PORT, SMTP_USER,
 * SMTP_PASSWORD, EMAIL_FROM). Without SMTP_HOST and EMAIL_FROM email is off.
 */
@Injectable()
export class EmailService implements OnApplicationShutdown {
  private readonly from?: string;
  private readonly transport?: Transporter;

  constructor(config: ConfigService) {
    const host = config.get<string>('SMTP_HOST');
    this.from = config.get<string>('EMAIL_FROM');
    if (!host || !this.from) return;
    const port = Number(config.get('SMTP_PORT')) || 587;
    const user = config.get<string>('SMTP_USER');
    this.transport = createTransport({
      host,
      port,
      secure: port === 465,
      // Never send the password over an unencrypted connection.
      requireTLS: port !== 465 && !!user,
      auth: user ? { user, pass: config.get<string>('SMTP_PASSWORD') ?? '' } : undefined,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 30_000,
      // Messages carry only text we built; never read files or URLs into them.
      disableFileAccess: true,
      disableUrlAccess: true,
    });
  }

  get configured(): boolean {
    return !!this.transport;
  }

  async send(message: EmailMessage): Promise<void> {
    if (!this.transport) throw new EmailServerUnavailableError('Email is not set up on this server');
    try {
      await this.transport.sendMail({ from: this.from, ...message });
    } catch (err: any) {
      if (SERVER_PROBLEMS.has(err?.code)) throw new EmailServerUnavailableError(err.message);
      throw err;
    }
  }

  onApplicationShutdown(): void {
    this.transport?.close();
  }
}
