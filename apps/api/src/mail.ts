import { Inject, Injectable, OnApplicationShutdown } from '@nestjs/common';
import { createTransport, Transporter } from 'nodemailer';
import { CONFIG, Config } from './config';

@Injectable()
export class Mail implements OnApplicationShutdown {
  private readonly transport?: Transporter;

  constructor(@Inject(CONFIG) private readonly config: Config) {
    // Connections are kept, because opening one takes longer than an email. Without limits a silent mail server would hold a sender for minutes.
    if (config.smtpUrl) this.transport = createTransport({ url: config.smtpUrl, pool: true, maxConnections: config.mailConnections, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000 });
  }

  onApplicationShutdown(): void {
    this.transport?.close();
  }

  /** In both languages, because the recipient has not chosen one yet. Throws when the email could not be handed over. Links carry a secret: never log them. */
  async passwordLink(to: string, token: string, kind: 'invite' | 'reset'): Promise<void> {
    const { academyName, academySlug, appUrl } = this.config;
    // The token sits after "#", which browsers do not send to servers or in referrers.
    const link = `${appUrl}/set-password?academy=${academySlug}#${token}`;
    const [subject, text] =
      kind === 'invite'
        ? [`Your ${academyName} account | حسابك في ${academyName}`,
          `${academyName} created an account for you. Choose a password within 3 days:\n\nأنشأت ${academyName} حسابًا لك. اختر كلمة مرور خلال 3 أيام:\n\n${link}`]
        : [`Reset your ${academyName} password | إعادة تعيين كلمة المرور في ${academyName}`,
          `Choose a new password within 30 minutes. If you did not ask for this, ignore this email. Your password has not changed.\n\nاختر كلمة مرور جديدة خلال 30 دقيقة. إذا لم تطلب ذلك فتجاهل هذه الرسالة، فكلمة مرورك لم تتغير.\n\n${link}`];
    await this.send(to, subject, text);
  }

  /** Throws when the email could not be handed over. */
  async send(to: string, subject: string, text: string): Promise<void> {
    if (!this.transport) throw new Error('SMTP_URL is not set');
    await this.transport.sendMail({ from: this.config.mailFrom, to, subject, text });
  }
}
