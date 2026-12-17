import type { ConfirmChannel } from 'amqplib';

export function publishConfirmed(
  channel: ConfirmChannel,
  exchange: string,
  routingKey: string,
  message: Buffer,
  messageId: string,
  headers: Record<string, unknown> = {}
): Promise<void> {
  return new Promise((resolve, reject) => {
    channel.publish(exchange, routingKey, message, {
      persistent: true,
      contentType: 'application/json',
      messageId,
      headers
    }, (error) => error ? reject(error) : resolve());
  });
}
