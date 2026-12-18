import { Injectable, Logger } from '@nestjs/common';
import { NotificationChannel } from '@library/contracts';

/** One message leaving the app on an outside channel (email today; SMS or WhatsApp later). */
export interface OutgoingNotification {
  channel: NotificationChannel;
  userId: string;
  eventType: string;
  title: string;
  body: string;
}

/**
 * Sends notifications over outside channels. In-app notifications never come
 * through here: they are shown from the database.
 *
 * The app ships with LogNotificationSender, which only writes the message to the
 * server log. To send real email, write a sender for the chosen provider
 * (Amazon SES, Resend, ...) that looks up the user's email address and calls
 * the provider, then bind it to NOTIFICATION_SENDER in NotificationsModule.
 * Throwing from send() marks the delivery FAILED, and the delivery job retries
 * it up to 3 times.
 */
export interface NotificationSender {
  send(message: OutgoingNotification): Promise<void>;
}

export const NOTIFICATION_SENDER = Symbol('NOTIFICATION_SENDER');

@Injectable()
export class LogNotificationSender implements NotificationSender {
  private readonly logger = new Logger('NotificationSender');

  async send(message: OutgoingNotification): Promise<void> {
    this.logger.log(
      `[${message.channel} not sent: no provider configured] to user ${message.userId}: ${message.title}`,
    );
  }
}
