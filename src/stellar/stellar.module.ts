import { Global, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { StellarErrorMapper } from './stellar-error.mapper';
import { StellarGateway, StellarNetwork } from './stellar.gateway';
import { HorizonStellarGateway } from './horizon-stellar.gateway';
import { FakeStellarGateway } from './testing/fake-stellar.gateway';

/**
 * Provides the StellarGateway: Horizon when STELLAR_ENABLED=true, otherwise
 * the in-memory FakeStellarGateway, as FakePaymentProvider stands in for a
 * payment provider. The choice is logged at startup so it cannot go
 * unnoticed.
 */
@Global()
@Module({
  providers: [
    StellarErrorMapper,
    {
      provide: StellarGateway,
      inject: [ConfigService, StellarErrorMapper],
      useFactory: (
        config: ConfigService,
        errors: StellarErrorMapper,
      ): StellarGateway => {
        const logger = new Logger('StellarModule');
        const network =
          config.get<StellarNetwork>('stellar.network') ?? 'testnet';
        if (config.get<boolean>('stellar.enabled')) {
          const horizonUrl = config.get<string>('stellar.horizonUrl');
          logger.log(`Stellar gateway: Horizon (${network})`);
          return new HorizonStellarGateway({ network, horizonUrl }, errors);
        }
        logger.warn(
          'Stellar gateway: in-memory fake (STELLAR_ENABLED is not true); nothing reaches the network',
        );
        return new FakeStellarGateway('petad-dev', { network });
      },
    },
  ],
  exports: [StellarGateway, StellarErrorMapper],
})
export class StellarModule {}
