/**
 * The StellarGateway contract against the real Stellar testnet.
 *
 * Not part of `npm test`, `npm run test:e2e` or the pull-request CI: it
 * needs the network. Run it with `npm run test:stellar`; the nightly
 * workflow (.github/workflows/stellar-testnet.yml) does, and opens an
 * issue when it fails. Accounts are fresh keypairs funded by friendbot, so
 * no secret is needed.
 *
 * STELLAR_TESTNET_HORIZON_URL and STELLAR_FRIENDBOT_URL override the public
 * endpoints, e.g. for a local quickstart container.
 */
import { HorizonStellarGateway } from '../../src/stellar/horizon-stellar.gateway';
import { describeStellarGatewayContract } from '../../src/stellar/testing/stellar-gateway.contract';

const horizonUrl =
  process.env.STELLAR_TESTNET_HORIZON_URL ??
  'https://horizon-testnet.stellar.org';
const friendbotUrl =
  process.env.STELLAR_FRIENDBOT_URL ?? 'https://friendbot.stellar.org';

async function friendbot(publicKey: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(
      `${friendbotUrl}/?addr=${encodeURIComponent(publicKey)}`,
    );
    if (response.ok) {
      return;
    }
    // Friendbot is shared and rate limited: back off and try again.
    if (attempt >= 5) {
      throw new Error(
        `friendbot could not fund ${publicKey}: HTTP ${response.status}`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, attempt * 3_000));
  }
}

describeStellarGatewayContract(
  'HorizonStellarGateway on testnet',
  () =>
    Promise.resolve({
      gateway: new HorizonStellarGateway({ network: 'testnet', horizonUrl }),
      fund: friendbot,
    }),
  60_000,
);
