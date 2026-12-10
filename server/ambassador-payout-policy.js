export function amountCents(value) {
 if(!/^(0|[1-9]\d*)(\.\d{1,2})?$/.test(String(value)))throw Error('Use a USD amount with at most two decimal places');
 const [whole,fraction='']=String(value).split('.');const n=Number(whole)*100+Number(fraction.padEnd(2,'0'));
 if(!Number.isSafeInteger(n)||n<=0||n>100000000)throw Error('Amount must be greater than zero and at most $1,000,000');return n;
}
export function residualCents(net,bps){if(!Number.isSafeInteger(net)||net<=0||!Number.isInteger(bps)||bps<0||bps>10000)throw Error('Invalid residual calculation');return Number(BigInt(net)*BigInt(bps)/10000n);}
export function recipientReady(account,ambassadorId){return account?.metadata?.opentill_entity==='Ambassador'&&account?.metadata?.opentill_id===ambassadorId&&account?.details_submitted===true&&account?.payouts_enabled===true&&account?.capabilities?.transfers==='active'&&!account?.requirements?.disabled_reason;}
export function canExecute(row,confirmation){return row?.status==='reviewed'&&row.currency==='usd'&&Number(row.amount_cents)>0&&String(confirmation)===String(row.amount_cents);}
export function matchingTransfer(t,row){return t?.id&&t.destination===row.destination&&t.amount===Number(row.amount_cents)&&t.currency==='usd'&&t.metadata?.opentill_payout_id===row.id&&t.metadata?.ambassador_id===row.ambassador_id;}
