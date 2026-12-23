-- Coins on HyperEVM can be held and swapped too, through the same KyberSwap router.
ALTER TABLE evm_tokens DROP CONSTRAINT evm_tokens_network_check;
ALTER TABLE evm_tokens ADD CONSTRAINT evm_tokens_network_check CHECK (network IN ('ethereum','base','bsc','hyperevm'));
ALTER TABLE evm_swaps DROP CONSTRAINT evm_swaps_network_check;
ALTER TABLE evm_swaps ADD CONSTRAINT evm_swaps_network_check CHECK (network IN ('ethereum','base','bsc','hyperevm'));
