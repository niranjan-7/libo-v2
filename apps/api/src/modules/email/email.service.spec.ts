import { ConfigService } from '@nestjs/config';
import { AddressInfo, createServer, Server } from 'net';
import { EmailServerUnavailableError, EmailService } from './email.service';

/** Just enough SMTP to take a message; `rcptReply` can refuse the address. */
function smtpServer(received: string[], rcptReply = '250 OK'): Promise<Server> {
  const server = createServer((socket) => {
    let inData = false;
    let message = '';
    socket.write('220 test\r\n');
    socket.on('error', () => undefined);
    socket.on('data', (chunk) => {
      if (inData) {
        message += chunk.toString();
        if (!message.endsWith('\r\n.\r\n')) return;
        received.push(message);
        inData = false;
        socket.write('250 taken\r\n');
        return;
      }
      for (const line of chunk.toString().split('\r\n').filter(Boolean)) {
        if (/^DATA/i.test(line)) {
          inData = true;
          message = '';
          socket.write('354 go on\r\n');
        } else if (/^RCPT/i.test(line)) socket.write(`${rcptReply}\r\n`);
        else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n');
        else socket.write('250 OK\r\n');
      }
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

const service = (settings: Record<string, unknown>) => new EmailService(new ConfigService(settings));
const at = (server: Server) => ({
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: (server.address() as AddressInfo).port,
  EMAIL_FROM: 'Branch One <library@example.test>',
});
const message = { to: ['reader@example.test'], subject: 'Due soon: Dune', text: 'Please return it.' };

describe('EmailService', () => {
  it('is off until both a server and a sender are set', async () => {
    expect(service({}).configured).toBe(false);
    expect(service({ SMTP_HOST: 'smtp.example.test' }).configured).toBe(false);
    await expect(service({}).send(message)).rejects.toBeInstanceOf(EmailServerUnavailableError);
  });

  it('delivers a message with its attachment over SMTP', async () => {
    const received: string[] = [];
    const server = await smtpServer(received);
    try {
      await service(at(server)).send({
        ...message,
        attachments: [{ filename: 'loans.csv', content: '\uFEFFTitle\r\nDune\r\n', contentType: 'text/csv; charset=utf-8' }],
      });
    } finally {
      server.close();
    }
    expect(received).toHaveLength(1);
    expect(received[0]).toContain('From: Branch One <library@example.test>');
    expect(received[0]).toContain('Subject: Due soon: Dune');
    expect(received[0]).toContain('filename=loans.csv');
    expect(received[0]).toContain(Buffer.from('\uFEFFTitle\r\nDune\r\n').toString('base64'));
  });

  it('tells a server that is down apart from an address that is refused', async () => {
    const server = await smtpServer([], '550 no such user');
    const settings = at(server);
    const refused = await service(settings).send(message).catch((err) => err);
    expect(refused).toBeInstanceOf(Error);
    expect(refused).not.toBeInstanceOf(EmailServerUnavailableError);
    await new Promise((resolve) => server.close(resolve));
    await expect(service(settings).send(message)).rejects.toBeInstanceOf(EmailServerUnavailableError);
  });

  it('refuses to send a password over an unencrypted connection', async () => {
    const received: string[] = [];
    const server = await smtpServer(received);
    try {
      await expect(service({ ...at(server), SMTP_USER: 'u', SMTP_PASSWORD: 'p' }).send(message)).rejects.toThrow();
    } finally {
      server.close();
    }
    expect(received).toEqual([]);
  });
});
