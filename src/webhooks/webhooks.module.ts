import { Module } from '@nestjs/common';
import { WebhookController } from './webhook.controller';
import { WebhookRuntimeModule } from './webhook-runtime.module';

@Module({
  imports: [WebhookRuntimeModule],
  controllers: [WebhookController],
  exports: [WebhookRuntimeModule],
})
export class WebhooksModule {}
