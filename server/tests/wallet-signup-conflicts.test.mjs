import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createWalletAccount} from '../wallet-signup.js';
const details={role:'ambassador',name:'Test user',email:'test@example.invalid',company:'Test business'};
test('existing wallets identify their account role and cannot be registered a second time',async()=>{
 let writes=0;const db={query:async sql=>{if(sql.startsWith('INSERT'))writes++;if(sql.includes('FROM user_wallets'))return [[{user_id:'existing'}]];if(sql.includes('WHERE email'))return [[]];if(sql.includes('SELECT role'))return [[{role:'builder'}]];throw Error('Unexpected query');}};
 await assert.rejects(createWalletAccount(db,details,'owned-wallet'),e=>e.status===409&&e.code==='WALLET_ALREADY_REGISTERED'&&e.message.includes('Builder'));
 assert.equal(writes,0);
});
test('email conflicts are distinguished from wallet conflicts without linking another wallet',async()=>{
 let writes=0;const db={query:async sql=>{if(sql.startsWith('INSERT'))writes++;if(sql.includes('FROM user_wallets'))return [[]];if(sql.includes('WHERE email'))return [[{id:'existing'}]];throw Error('Unexpected query');}};
 await assert.rejects(createWalletAccount(db,details,'new-wallet'),e=>e.status===409&&e.code==='EMAIL_ALREADY_REGISTERED'&&e.message.includes('different email'));
 assert.equal(writes,0);
});
