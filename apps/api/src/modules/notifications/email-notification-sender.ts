import { NotificationChannel } from '@library/contracts';
import { DataSource } from 'typeorm';
import { EmailService } from '../email/email.service';
import { NotificationSender, OutgoingNotification } from './notification-sender';

/** Emails notifications to the address on the user's account. */
export class EmailNotificationSender implements NotificationSender {
  constructor(
    private readonly email: EmailService,
    private readonly controlPlane: DataSource,
  ) {}

  async send(message: OutgoingNotification): Promise<void> {
    if (message.channel !== NotificationChannel.EMAIL) throw new Error(`Nothing is set up to send ${message.channel}`);
    const [user] = await this.controlPlane.query(
      `SELECT "email" FROM "users" WHERE "user_id" = $1 AND "status" = 'ACTIVE'`,
      [message.userId],
    );
    if (!user) throw new Error('This user has no active account to email');
    await this.email.send({
      to: [user.email],
      subject: message.title,
      text: [message.body, `-- \n${message.libraryName ?? 'Your library'}`].join('\n\n'),
    });
  }
}
