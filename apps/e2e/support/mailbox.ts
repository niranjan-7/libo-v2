import { createServer } from 'net';
import { SMTP_PORT } from './env';

/** Takes the API's email on this computer, so a test can read it and nothing is really sent. */
export async function openMailbox() {
  const messages: string[] = [];
  const server = createServer((socket) => {
    let message: string | null = null;
    socket.write('220 test\r\n');
    socket.on('error', () => undefined);
    socket.on('data', (chunk) => {
      if (message !== null) {
        message += chunk.toString();
        if (!message.endsWith('\r\n.\r\n')) return;
        messages.push(message.replace(/=\r\n/g, '').replace(/=3D/g, '=')); // undo quoted-printable
        message = null;
        socket.write('250 taken\r\n');
        return;
      }
      for (const line of chunk.toString().split('\r\n').filter(Boolean)) {
        if (/^DATA/i.test(line)) {
          message = '';
          socket.write('354 go on\r\n');
        } else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n');
        else socket.write('250 OK\r\n');
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(SMTP_PORT, '127.0.0.1', resolve);
  });
  return {
    /** The messages to one address, oldest first. */
    to: (email: string) => messages.filter((m) => m.includes(`To: ${email}`)),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
