// Brecknell 67XXU service manual, sections 7.5–7.6.1 (NCI-SCP01).
// Only the read command W<CR> is sent. No zero, tare, calibration or unit commands.
export const SCALE_PROTOCOL = 'brecknell_6700u_nci';
export const SCALE_MAX_AGE_MS = 5000;
export const SCALE_DEFAULTS = Object.freeze({ enabled: false, protocol: SCALE_PROTOCOL, baudRate: 9600, format: '8n1' });
export const SCALE_BAUD_RATES = Object.freeze([1200, 2400, 4800, 9600, 19200, 38400]);
const FORMATS = Object.freeze({ '8n1': {dataBits: 8, parity: 'none'}, '7e1': {dataBits: 7, parity: 'even'}, '7o1': {dataBits: 7, parity: 'odd'} });
const GRAMS = Object.freeze({ g: 1, kg: 1000, lb: 453.59237, oz: 28.349523125 });

export function scalePortOptions(settings = {}) {
  if (settings.protocol !== SCALE_PROTOCOL) throw new Error('Select the supported Brecknell 6700U NCI protocol.');
  const baudRate = Number(settings.baudRate);
  if (!SCALE_BAUD_RATES.includes(baudRate) || !Object.hasOwn(FORMATS, settings.format)) throw new Error('Choose a supported scale baud rate and data format.');
  return { baudRate, ...FORMATS[settings.format], stopBits: 1, flowControl: 'none', bufferSize: 1024 };
}

export function parseNciWeight(frame, observedAt = Date.now()) {
  if (typeof frame !== 'string' || frame.length > 128 || /[^\x00-\x7f]/.test(frame)) throw new Error('Invalid scale response. Check protocol and serial settings.');
  // Require the complete weight AND all four status bytes. A number alone is unsafe.
  const parts = /^\n([^\r\n]+)\r\n([\x30-\x3f][\x70-\x7f][\x70-\x7f][\x30-\x3f])\r\x03$/.exec(frame);
  if (!parts) throw new Error('Scale response does not match Brecknell 6700U NCI.');
  const [h1, h2, h3, h4] = Array.from(parts[2], c => c.charCodeAt(0) & 15);
  if (h1 & 1) throw new Error('Weight is moving. Wait for the scale to stabilize and read again.');
  if (h2 & 3 || /[\^_]/.test(parts[1])) throw new Error('Scale is outside its weighing range.');
  if (h1 & 12 || h2 & 12 || h3 & 8 || /-{2,}/.test(parts[1])) throw new Error('Scale reports a hardware, calibration or zero error.');
  if (h4 & 4) throw new Error('Turn off HOLD on the scale before reading a sale weight.');
  if (h4 & 3) throw new Error('Use normal weighing mode, not count or percent mode.');
  if (h4 & 8) throw new Error('Scale battery is low. Restore power before weighing.');
  const value = /^ *(-?\d{1,6}(?:\.\d{1,6})?) *(kg|lb|g|oz) *$/.exec(parts[1]);
  if (!value) throw new Error('Use a single kg, lb, g or oz unit on the scale. Mixed lb:oz is not supported.');
  const weight = Number(value[1]);
  if (!Number.isFinite(weight) || weight <= 0 || h1 & 2) throw new Error('Place a positive load on the scale and read again.');
  if (!Number.isFinite(observedAt)) throw new Error('Invalid scale reading time.');
  return Object.freeze({ weight, unit: value[2], stable: true, net: Boolean(h3 & 4), observedAt, protocol: SCALE_PROTOCOL });
}

export function weightForProduct(reading, targetUnit, now = Date.now()) {
  if (!reading || reading.protocol !== SCALE_PROTOCOL || reading.stable !== true ||
      !Number.isFinite(reading.observedAt) || now < reading.observedAt || now - reading.observedAt > SCALE_MAX_AGE_MS) {
    throw new Error('Read the scale again. A stable reading expires after 5 seconds.');
  }
  if (!Object.hasOwn(GRAMS, reading.unit) || !Object.hasOwn(GRAMS, targetUnit)) throw new Error('Unsupported product weight unit. Use lb, oz, kg or g.');
  if (!Number.isFinite(reading.weight) || reading.weight <= 0) throw new Error('A positive scale weight is required.');
  const converted = Number((reading.weight * GRAMS[reading.unit] / GRAMS[targetUnit]).toFixed(6));
  return validateSaleWeight(converted);
}

export function validateSaleWeight(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+(?:\.\d+)?$/.test(value.trim()))) throw new Error('Enter a valid positive weight.');
  const weight = Number(value);
  // Matches the existing server-authoritative checkout quantity limit.
  if (!Number.isFinite(weight) || weight <= 0 || weight > 1000) throw new Error('Weight must be greater than zero and at most 1,000 product units per line.');
  return weight;
}

export function weightedProduct(product, value) {
  const weight = validateSaleWeight(value), unit = product?.weight_unit || 'lb', price = Number(product?.price);
  if (product?.pricing_type !== 'weight' || !Object.hasOwn(GRAMS, unit) || !Number.isFinite(price) || price < 0 || price > 999999.99 || Math.abs(price * 100 - Math.round(price * 100)) > 1e-5) throw new Error('Check this product’s weight unit and catalog price.');
  const total = Math.round(Math.round(price * 100) * weight) / 100;
  if (!Number.isFinite(total) || total > 999999.99) throw new Error('This weighed line exceeds the checkout amount limit.');
  return { ...product, _weight: weight, _weight_unit: unit, _calculated_price: total };
}

export function posCheckoutQuantity(item) {
  if (item?.pricing_type !== 'weight') return item.quantity;
  if (item.quantity !== 1) throw new Error('Reweigh this line before checkout.');
  return validateSaleWeight(item.weight);
}

export function posOrderWeightFields(item) {
  if (item?.pricing_type !== 'weight') return {quantity:item?.quantity || 0, unit_price:item?.price || 0};
  const weighted = weightedProduct(item, posCheckoutQuantity(item));
  return {quantity:weighted._weight, unit_price:Number(item.price), pricing_type:'weight', weight:weighted._weight, weight_unit:weighted._weight_unit};
}

export function restoreWeighedCartLine(item, product) {
  if (item?.pricing_type !== 'weight' && product?.pricing_type !== 'weight') return null;
  const weight = validateSaleWeight(item.weight ?? item.quantity);
  const weighted = weightedProduct({...(product || {}),name:item.product_name,pricing_type:'weight',weight_unit:item.weight_unit || product?.weight_unit || 'lb',price:item.unit_price}, weight);
  // Old held orders sometimes stored quantity=1 but an extended weighed total.
  // Never silently infer weight from an amount or turn them into one whole unit.
  if (!Number.isFinite(Number(item.item_total)) || Math.abs(Number(item.item_total) - weighted._calculated_price) > 0.001 || (item.modifiers || []).length) throw new Error('Reweigh this held item before checkout; its saved weight and price do not agree.');
  return {...weighted,id:item.product_id,quantity:1,weight,weight_unit:weighted._weight_unit,modifiers:[],modifierTotal:0,itemTotal:weighted._calculated_price};
}

async function boundedCleanup(operation, timeoutMs = 1000) {
  let timer;
  try {
    return await Promise.race([Promise.resolve(operation).then(() => true, () => false), new Promise(resolve => {timer=setTimeout(()=>resolve(false),timeoutMs);})]);
  } finally { clearTimeout(timer); }
}

// One browser-local connection, owned by a merchant/station view; never persisted.
export class SerialScale {
  constructor(serial, settings, { timeoutMs = 2000, quietMs = 120, now = Date.now, onDisconnect = () => {}, beforeOpen = async () => {} } = {}) {
    this.serial = serial; this.options = scalePortOptions(settings);
    this.timeoutMs = timeoutMs; this.quietMs = quietMs; this.now = now; this.onDisconnect = onDisconnect;
    this.beforeOpen = beforeOpen;
    this.generation = 0; this.port = null; this.reader = null; this.pending = null; this.reading = false;
    this.lastInputAt = 0; this.active = false;
    this.closing = null; this.closeFailed = false;
  }

  async connect() {
    if (this.port && this.active) return;
    if (!this.serial?.requestPort) throw new Error('Direct scale input requires desktop Chrome or Edge over HTTPS. Manual entry is still available.');
    const generation = ++this.generation;
    // Must run directly from the Connect button's user gesture.
    const port = await this.serial.requestPort();
    await this.beforeOpen();
    if (this.closing) await this.closing;
    if (generation !== this.generation) throw new Error('Scale connection cancelled.');
    if (this.closeFailed) throw new Error('The previous scale port could not close cleanly. Reload POS before reconnecting.');
    await port.open(this.options);
    if (generation !== this.generation) { await port.close(); throw new Error('Scale connection cancelled.'); }
    if (!port.readable || !port.writable) { await port.close(); throw new Error('Scale serial port is unavailable.'); }
    this.port = port; this.active = true; this.lastInputAt = this.now();
    this.reader = port.readable.getReader();
    this.pump = this.readLoop();
  }

  finish(error, value) {
    const pending = this.pending;
    if (!pending) return;
    this.pending = null; clearTimeout(pending.timer);
    if (error) pending.reject(error); else pending.resolve(value);
  }

  async readLoop() {
    const reader = this.reader;
    try {
      while (this.active) {
        const {value, done} = await reader.read();
        if (done) break;
        this.lastInputAt = this.now();
        if (!this.pending) continue; // Drain unsolicited/previous replies; do not cache weights.
        if (!(value instanceof Uint8Array) || value.length > 128) { this.finish(new Error('Scale response is too large. Check the protocol.')); continue; }
        this.pending.buffer += String.fromCharCode(...value);
        if (this.pending.buffer.length > 128) { this.finish(new Error('Scale response is too large. Check the protocol.')); continue; }
        if (this.pending.buffer.includes('\x03')) {
          try { this.finish(null, parseNciWeight(this.pending.buffer, this.now())); }
          catch (error) { this.finish(error); }
        }
      }
      if (this.active) throw new Error('Scale disconnected. Reconnect it to read a new weight.');
    } catch (error) {
      this.finish(error);
      if (this.active) {
        this.active = false;
        this.onDisconnect(error);
        // Release the stream lock before closing after an unplug/read failure.
        queueMicrotask(() => { void this.close(); });
      }
    } finally { reader.releaseLock(); }
  }

  async readWeight() {
    if (!this.port || !this.active) throw new Error('Connect the scale first.');
    if (this.reading) throw new Error('A scale reading is already in progress.');
    this.reading = true;
    const port = this.port, generation = this.generation;
    try {
      // NCI has no request IDs. Require a quiet input before requesting, rather
      // than accepting a stale/continuous stream as a fresh response.
      const deadline = this.now() + this.timeoutMs;
      while (this.now() - this.lastInputAt < this.quietMs) {
        if (this.now() >= deadline) throw new Error('Scale is streaming unsolicited data. Select NCI-SCP01 request mode.');
        await new Promise(resolve => setTimeout(resolve, this.quietMs));
      }
      if (generation !== this.generation || !this.active) throw new Error('Scale disconnected.');
      const reply = new Promise((resolve, reject) => {
        this.pending = { resolve, reject, buffer: '', timer: setTimeout(() => {
          this.finish(new Error('No complete scale response. Reconnect and check the cable, NCI protocol and serial settings.'));
          void this.close(); // Discard late replies before another request can run.
        }, this.timeoutMs) };
      });
      // Attach the rejection handler before an asynchronous write can fail/timeout.
      const result = reply.then(value => ({value}), error => ({error}));
      let writer;
      try {
        writer = port.writable.getWriter(); this.writer = writer;
        const write = writer.write(new Uint8Array([0x57, 0x0d]));
        // A hung OS write must not prevent the reply deadline from taking effect.
        await Promise.race([write, result.then(outcome => {if (outcome.error) throw outcome.error;})]);
      } catch (error) { this.finish(error); void this.close(); }
      finally { if (writer) writer.releaseLock(); if (this.writer === writer) this.writer = null; }
      const outcome = await result;
      if (outcome.error) throw outcome.error;
      if (generation !== this.generation || !this.active) throw new Error('Scale disconnected before the reading completed.');
      return outcome.value;
    } finally { this.reading = false; }
  }

  async close() {
    if (this.closing) return this.closing;
    ++this.generation;
    this.active = false;
    this.finish(new Error('Scale disconnected.'));
    const port = this.port, reader = this.reader, pump = this.pump, writer = this.writer;
    this.port = null; this.reader = null; this.pump = null; this.writer = null;
    const closing = (async () => {
      // Capture owned resources: an older cleanup must never cancel a new port.
      if (writer) { try { await boundedCleanup(writer.abort()); } catch { /* Already released. */ } }
      if (reader) { try { await boundedCleanup(reader.cancel()); } catch { /* Already unplugged. */ } }
      if (pump && !await boundedCleanup(pump)) this.closeFailed = true;
      if (port && !await boundedCleanup(port.close())) this.closeFailed = true;
    })();
    this.closing = closing;
    try { await closing; } finally { if (this.closing === closing) this.closing = null; }
  }
}
