import { Logger } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { HorizonStellarGateway } from './horizon-stellar.gateway';
import { StellarGateway } from './stellar.gateway';
import { StellarModule } from './stellar.module';
import { FakeStellarGateway } from './testing/fake-stellar.gateway';

async function gatewayWith(stellar: Record<string, unknown>) {
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        isGlobal: true,
        ignoreEnvFile: true,
        load: [() => ({ stellar })],
      }),
      StellarModule,
    ],
  }).compile();
  return moduleRef.get(StellarGateway);
}

describe('StellarModule', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('uses the in-memory fake unless Stellar is enabled, so tests never reach the network', async () => {
    const gateway = await gatewayWith({ enabled: false, network: 'testnet' });
    expect(gateway).toBeInstanceOf(FakeStellarGateway);
  });

  it('uses Horizon on the configured network when enabled', async () => {
    const gateway = await gatewayWith({
      enabled: true,
      network: 'testnet',
      horizonUrl: 'https://horizon-testnet.stellar.org',
    });
    expect(gateway).toBeInstanceOf(HorizonStellarGateway);
    expect(gateway.network).toBe('testnet');
  });
});
