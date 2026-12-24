// C:/Users/HUAWEI/.dsh/profiles/desktop/node_modules/@deepseek-ai/cosmokit/lib/index.js
function isNullable(value) {
  return value === null || value === void 0;
}
function isPlainObject(data) {
  return data && typeof data === "object" && !Array.isArray(data);
}
function filterKeys(object, filter) {
  return Object.fromEntries(Object.entries(object).filter(([key, value]) => filter(key, value)));
}
function mapValues(object, transform) {
  return Object.fromEntries(Object.entries(object).map(([key, value]) => [key, transform(value, key)]));
}
function pick(source, keys, forced) {
  if (!keys) return { ...source };
  const result = {};
  for (const key of keys) if (forced || source[key] !== void 0) result[key] = source[key];
  return result;
}
var write = /* @__PURE__ */ Symbol.for("cosmokit.volatile.write");
function snapshot(value, ancestors = /* @__PURE__ */ new Set()) {
  if (typeof value === "function") throw new TypeError("volatile config cannot contain functions");
  if (value === null || typeof value !== "object") return value;
  if (ancestors.has(value)) throw new TypeError("volatile config cannot contain cycles");
  ancestors.add(value);
  try {
    if (Array.isArray(value)) return Object.freeze(value.map((item) => snapshot(item, ancestors)));
    if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) throw new TypeError("volatile config objects must be plain objects or arrays");
    return Object.freeze(Object.fromEntries(Object.entries(value).map(([key, item]) => [key, snapshot(item, ancestors)])));
  } finally {
    ancestors.delete(value);
  }
}
function createVolatile(value) {
  let current = snapshot(value);
  return Object.freeze({
    get: () => current,
    [write]: (value2) => {
      current = value2;
    }
  });
}
function isVolatile(value) {
  return typeof value === "object" && value !== null && write in value;
}
function is(type, value) {
  if (arguments.length === 1) return (value2) => is(type, value2);
  return type in globalThis && value instanceof globalThis[type] || Object.prototype.toString.call(value).slice(8, -1) === type;
}
function isArrayBufferLike(value) {
  return is("ArrayBuffer", value) || is("SharedArrayBuffer", value);
}
function isArrayBufferSource(value) {
  return isArrayBufferLike(value) || ArrayBuffer.isView(value);
}
var Binary;
(function(Binary2) {
  Binary2.is = isArrayBufferLike;
  Binary2.isSource = isArrayBufferSource;
  function fromSource(source) {
    if (ArrayBuffer.isView(source)) return source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength);
    else return source;
  }
  Binary2.fromSource = fromSource;
  function toBase64(source) {
    source = fromSource(source);
    if (typeof Buffer !== "undefined") return Buffer.from(source).toString("base64");
    let binary = "";
    const bytes = new Uint8Array(source);
    for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
  }
  Binary2.toBase64 = toBase64;
  function fromBase64(source) {
    if (typeof Buffer !== "undefined") return fromSource(Buffer.from(source, "base64"));
    return Uint8Array.from(atob(source), (c) => c.charCodeAt(0));
  }
  Binary2.fromBase64 = fromBase64;
  function toHex(source) {
    source = fromSource(source);
    if (typeof Buffer !== "undefined") return Buffer.from(source).toString("hex");
    return Array.from(new Uint8Array(source), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  Binary2.toHex = toHex;
  function fromHex(source) {
    if (typeof Buffer !== "undefined") return fromSource(Buffer.from(source, "hex"));
    const hex = source.length % 2 === 0 ? source : source.slice(0, source.length - 1);
    const buffer = [];
    for (let i = 0; i < hex.length; i += 2) buffer.push(parseInt(`${hex[i]}${hex[i + 1]}`, 16));
    return Uint8Array.from(buffer).buffer;
  }
  Binary2.fromHex = fromHex;
})(Binary || (Binary = {}));
var base64ToArrayBuffer = Binary.fromBase64;
var arrayBufferToBase64 = Binary.toBase64;
var hexToArrayBuffer = Binary.fromHex;
var arrayBufferToHex = Binary.toHex;
function clone(source, refs = /* @__PURE__ */ new Map()) {
  if (!source || typeof source !== "object") return source;
  if (is("Date", source)) return new Date(source.valueOf());
  if (is("RegExp", source)) return new RegExp(source.source, source.flags);
  if (isArrayBufferLike(source)) return source.slice(0);
  if (ArrayBuffer.isView(source)) return source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength);
  const cached = refs.get(source);
  if (cached) return cached;
  if (Array.isArray(source)) {
    const result2 = [];
    refs.set(source, result2);
    source.forEach((value, index) => {
      result2[index] = Reflect.apply(clone, null, [value, refs]);
    });
    return result2;
  }
  const result = Object.create(Object.getPrototypeOf(source));
  refs.set(source, result);
  for (const key of Reflect.ownKeys(source)) {
    const descriptor = { ...Reflect.getOwnPropertyDescriptor(source, key) };
    if ("value" in descriptor) descriptor.value = Reflect.apply(clone, null, [descriptor.value, refs]);
    Reflect.defineProperty(result, key, descriptor);
  }
  return result;
}
function deepEqual(a, b, strict) {
  const ancestors = /* @__PURE__ */ new Set();
  function compare(a2, b2) {
    if (a2 === b2) return true;
    if (isVolatile(a2) || isVolatile(b2)) return isVolatile(a2) && isVolatile(b2);
    if (!strict && isNullable(a2) && isNullable(b2)) return true;
    if (typeof a2 !== typeof b2 || typeof a2 !== "object" || !a2 || !b2) return false;
    if (ancestors.has(a2)) return false;
    function check(test, then) {
      return test(a2) ? test(b2) ? then(a2, b2) : false : test(b2) ? false : void 0;
    }
    ancestors.add(a2);
    try {
      return check(Array.isArray, (a3, b3) => {
        if (a3.length !== b3.length) return false;
        for (let index = 0; index < a3.length; index++) if (!compare(a3[index], b3[index])) return false;
        return true;
      }) ?? check(is("Date"), (a3, b3) => a3.valueOf() === b3.valueOf()) ?? check(is("URL"), (a3, b3) => a3.href === b3.href) ?? check(is("RegExp"), (a3, b3) => a3.source === b3.source && a3.flags === b3.flags) ?? check(isArrayBufferLike, (a3, b3) => {
        if (a3.byteLength !== b3.byteLength) return false;
        const viewA = new Uint8Array(a3);
        const viewB = new Uint8Array(b3);
        for (let i = 0; i < viewA.length; i++) if (viewA[i] !== viewB[i]) return false;
        return true;
      }) ?? ((!strict || [a2, b2].every((value) => Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) && Object.keys({
        ...a2,
        ...b2
      }).every((key) => compare(a2[key], b2[key])));
    } finally {
      ancestors.delete(a2);
    }
  }
  return compare(a, b);
}
var Time;
(function(Time2) {
  Time2.millisecond = 1;
  Time2.second = 1e3;
  Time2.minute = Time2.second * 60;
  Time2.hour = Time2.minute * 60;
  Time2.day = Time2.hour * 24;
  Time2.week = Time2.day * 7;
  let timezoneOffset = (/* @__PURE__ */ new Date()).getTimezoneOffset();
  function setTimezoneOffset(offset) {
    timezoneOffset = offset;
  }
  Time2.setTimezoneOffset = setTimezoneOffset;
  function getTimezoneOffset() {
    return timezoneOffset;
  }
  Time2.getTimezoneOffset = getTimezoneOffset;
  function getDateNumber(date2 = /* @__PURE__ */ new Date(), offset) {
    if (typeof date2 === "number") date2 = new Date(date2);
    if (offset === void 0) offset = timezoneOffset;
    return Math.floor((date2.valueOf() / Time2.minute - offset) / 1440);
  }
  Time2.getDateNumber = getDateNumber;
  function fromDateNumber(value, offset) {
    const date2 = new Date(value * Time2.day);
    if (offset === void 0) offset = timezoneOffset;
    return new Date(+date2 + offset * Time2.minute);
  }
  Time2.fromDateNumber = fromDateNumber;
  const numeric = /\d+(?:\.\d+)?/.source;
  const timeRegExp = new RegExp(`^${[
    "w(?:eek(?:s)?)?",
    "d(?:ay(?:s)?)?",
    "h(?:our(?:s)?)?",
    "m(?:in(?:ute)?(?:s)?)?",
    "s(?:ec(?:ond)?(?:s)?)?"
  ].map((unit) => `(${numeric}${unit})?`).join("")}$`);
  function parseTime(source) {
    const capture = timeRegExp.exec(source);
    if (!capture) return 0;
    return (parseFloat(capture[1]) * Time2.week || 0) + (parseFloat(capture[2]) * Time2.day || 0) + (parseFloat(capture[3]) * Time2.hour || 0) + (parseFloat(capture[4]) * Time2.minute || 0) + (parseFloat(capture[5]) * Time2.second || 0);
  }
  Time2.parseTime = parseTime;
  function parseDate(date2) {
    const parsed = parseTime(date2);
    if (parsed) date2 = Date.now() + parsed;
    else if (/^\d{1,2}(:\d{1,2}){1,2}$/.test(date2)) date2 = `${(/* @__PURE__ */ new Date()).toLocaleDateString()}-${date2}`;
    else if (/^\d{1,2}-\d{1,2}-\d{1,2}(:\d{1,2}){1,2}$/.test(date2)) date2 = `${(/* @__PURE__ */ new Date()).getFullYear()}-${date2}`;
    return date2 ? new Date(date2) : /* @__PURE__ */ new Date();
  }
  Time2.parseDate = parseDate;
  function format(ms) {
    const abs = Math.abs(ms);
    if (abs >= Time2.day - Time2.hour / 2) return Math.round(ms / Time2.day) + "d";
    else if (abs >= Time2.hour - Time2.minute / 2) return Math.round(ms / Time2.hour) + "h";
    else if (abs >= Time2.minute - Time2.second / 2) return Math.round(ms / Time2.minute) + "m";
    else if (abs >= Time2.second) return Math.round(ms / Time2.second) + "s";
    return ms + "ms";
  }
  Time2.format = format;
  function toDigits(source, length = 2) {
    return source.toString().padStart(length, "0");
  }
  Time2.toDigits = toDigits;
  function template(template2, time = /* @__PURE__ */ new Date()) {
    return template2.replace("yyyy", time.getFullYear().toString()).replace("yy", time.getFullYear().toString().slice(2)).replace("MM", toDigits(time.getMonth() + 1)).replace("dd", toDigits(time.getDate())).replace("hh", toDigits(time.getHours())).replace("mm", toDigits(time.getMinutes())).replace("ss", toDigits(time.getSeconds())).replace("SSS", toDigits(time.getMilliseconds(), 3));
  }
  Time2.template = template;
})(Time || (Time = {}));

// C:/Users/HUAWEI/.dsh/profiles/desktop/node_modules/@deepseek-ai/schemastery/lib/index.mjs
var kSchema = /* @__PURE__ */ Symbol.for("schemastery");
var kValidationError = /* @__PURE__ */ Symbol.for("ValidationError");
globalThis.__schemastery_index__ ??= 0;
globalThis.__schemastery_refs__ = void 0;
var ValidationError = class extends TypeError {
  options;
  name = "ValidationError";
  constructor(message, options) {
    let prefix = "$";
    for (const segment of options.path || []) if (typeof segment === "string") prefix += "." + segment;
    else if (typeof segment === "number") prefix += "[" + segment + "]";
    else if (typeof segment === "symbol") prefix += `[Symbol(${segment.toString()})]`;
    if (prefix.startsWith(".")) prefix = prefix.slice(1);
    super((prefix === "$" ? "" : `${prefix} `) + message);
    this.options = options;
  }
  static is(error) {
    return !!error?.[kValidationError];
  }
};
Object.defineProperty(ValidationError.prototype, kValidationError, { value: true });
var Schema = function(options) {
  const schema = function(data, options2 = {}) {
    return Schema.resolve(data, schema, options2)[0];
  };
  if (options.refs) {
    const refs = mapValues(options.refs, (options2) => new Schema(options2));
    const getRef = (uid) => refs[uid];
    for (const key in refs) {
      const options2 = refs[key];
      options2.sKey = getRef(options2.sKey);
      options2.inner = getRef(options2.inner);
      options2.list = options2.list && options2.list.map(getRef);
      options2.dict = options2.dict && mapValues(options2.dict, getRef);
    }
    return refs[options.uid];
  }
  Object.assign(schema, options);
  if (typeof schema.callback === "string") try {
    schema.callback = new Function("return " + schema.callback)();
  } catch {
  }
  Object.defineProperty(schema, "uid", { value: globalThis.__schemastery_index__++ });
  Object.setPrototypeOf(schema, Schema.prototype);
  schema.meta ||= {};
  schema.toString = schema.toString.bind(schema);
  return schema;
};
Schema.prototype = Object.create(Function.prototype);
Schema.prototype[kSchema] = true;
Object.defineProperty(Schema.prototype, "~standard", { get() {
  return {
    version: 1,
    vendor: "schemastery",
    validate: (value) => {
      try {
        return { value: Schema.resolve(value, this, {})[0] };
      } catch (error) {
        if (ValidationError.is(error)) return { issues: [{
          message: error.message,
          path: error.options.path
        }] };
        throw error;
      }
    }
  };
} });
Schema.ValidationError = ValidationError;
Schema.prototype.toJSON = function toJSON() {
  if (globalThis.__schemastery_refs__) {
    globalThis.__schemastery_refs__[this.uid] ??= JSON.parse(JSON.stringify({ ...this }));
    return this.uid;
  }
  globalThis.__schemastery_refs__ = { [this.uid]: { ...this } };
  globalThis.__schemastery_refs__[this.uid] = JSON.parse(JSON.stringify({ ...this }));
  const result = {
    uid: this.uid,
    refs: globalThis.__schemastery_refs__
  };
  globalThis.__schemastery_refs__ = void 0;
  return result;
};
Schema.prototype.set = function set(key, value) {
  this.dict[key] = value;
  return this;
};
Schema.prototype.push = function push(value) {
  this.list.push(value);
  return this;
};
function mergeDesc(original, messages) {
  const result = typeof original === "string" ? { "": original } : { ...original };
  for (const locale in messages) {
    const value = messages[locale];
    if (value?.$description || value?.$desc) result[locale] = value.$description || value.$desc;
    else if (typeof value === "string") result[locale] = value;
  }
  return result;
}
function getInner(value) {
  return value?.$value ?? value?.$inner;
}
function extractKeys(data) {
  return filterKeys(data ?? {}, (key) => !key.startsWith("$"));
}
Schema.prototype.i18n = function i18n(messages) {
  const schema = Schema(this);
  const desc = mergeDesc(schema.meta.description, messages);
  if (Object.keys(desc).length) schema.meta.description = desc;
  if (schema.dict) schema.dict = mapValues(schema.dict, (inner, key) => {
    return inner.i18n(mapValues(messages, (data) => getInner(data)?.[key] ?? data?.[key]));
  });
  if (schema.list) schema.list = schema.list.map((inner, index) => {
    return inner.i18n(mapValues(messages, (data = {}) => {
      if (Array.isArray(getInner(data))) return getInner(data)[index];
      if (Array.isArray(data)) return data[index];
      return extractKeys(data);
    }));
  });
  if (schema.inner) schema.inner = schema.inner.i18n(mapValues(messages, (data) => {
    if (getInner(data)) return getInner(data);
    return extractKeys(data);
  }));
  if (schema.sKey) schema.sKey = schema.sKey.i18n(mapValues(messages, (data) => data?.$key));
  return schema;
};
Schema.prototype.extra = function extra(key, value) {
  const schema = Schema(this);
  schema.meta = {
    ...schema.meta,
    [key]: value
  };
  return schema;
};
for (const key of [
  "required",
  "disabled",
  "collapse",
  "hidden",
  "loose"
]) Object.assign(Schema.prototype, { [key](value = true) {
  const schema = Schema(this);
  schema.meta = {
    ...schema.meta,
    [key]: value
  };
  return schema;
} });
Schema.prototype.deprecated = function deprecated() {
  const schema = Schema(this);
  schema.meta.badges ||= [];
  schema.meta.badges.push({
    text: "deprecated",
    type: "danger"
  });
  return schema;
};
Schema.prototype.experimental = function experimental() {
  const schema = Schema(this);
  schema.meta.badges ||= [];
  schema.meta.badges.push({
    text: "experimental",
    type: "warning"
  });
  return schema;
};
Schema.prototype.pattern = function pattern(regexp) {
  const schema = Schema(this);
  const pattern2 = pick(regexp, ["source", "flags"]);
  schema.meta = {
    ...schema.meta,
    pattern: pattern2
  };
  return schema;
};
Schema.prototype.simplify = function simplify(value) {
  if (isVolatile(value)) value = value.get();
  if (deepEqual(value, this.meta.default, this.type === "dict")) return null;
  if (isNullable(value)) return value;
  if (this.type === "object" || this.type === "dict") {
    const result = {};
    for (const key in value) {
      const item = (this.type === "object" ? this.dict[key] : this.inner)?.simplify(value[key]);
      if (this.type === "dict" || !isNullable(item)) result[key] = item;
    }
    if (deepEqual(result, this.meta.default, this.type === "dict")) return null;
    return result;
  } else if (this.type === "array" || this.type === "tuple") {
    const result = [];
    value.forEach((value2, index) => {
      const schema = this.type === "array" ? this.inner : this.list[index];
      const item = schema ? schema.simplify(value2) : value2;
      result.push(item);
    });
    return result;
  } else if (this.type === "intersect") {
    const result = {};
    for (const item of this.list) Object.assign(result, item.simplify(value));
    return result;
  } else if (this.type === "union") for (const schema of this.list) try {
    Schema.resolve(value, schema, {});
    return schema.simplify(value);
  } catch {
  }
  return value;
};
Schema.prototype.toString = function toString(inline) {
  return formatters[this.type]?.(this, inline) ?? `Schema<${this.type}>`;
};
Schema.prototype.role = function role(role, extra2) {
  const schema = Schema(this);
  schema.meta = {
    ...schema.meta,
    role,
    extra: extra2
  };
  return schema;
};
for (const key of [
  "default",
  "link",
  "comment",
  "description",
  "max",
  "min",
  "step"
]) Object.assign(Schema.prototype, { [key](value) {
  const schema = Schema(this);
  schema.meta = {
    ...schema.meta,
    [key]: value
  };
  return schema;
} });
Schema.prototype.volatile = function volatile() {
  if (this.meta.volatile) throw new TypeError("volatile schema is already wrapped");
  return this.extra("volatile", true);
};
var resolvers = {};
var checkedVolatile = /* @__PURE__ */ Symbol("checked-volatile-schema");
function validateVolatileSchema(schema, path = [], blocked = false, seen = /* @__PURE__ */ new Map()) {
  const states = seen.get(schema) ?? /* @__PURE__ */ new Set();
  if (states.has(blocked)) return;
  states.add(blocked);
  seen.set(schema, states);
  if (schema.meta?.volatile && blocked) throw new ValidationError("volatile fields require a fixed object path without an enclosing volatile field", { path });
  const nested = blocked || !!schema.meta?.volatile;
  if (schema.dict) for (const [key, child] of Object.entries(schema.dict)) validateVolatileSchema(child, [...path, key], nested, seen);
  if (schema.sKey) validateVolatileSchema(schema.sKey, [...path, "<key>"], true, seen);
  if (schema.inner && (schema.type !== "lazy" || schema.inner[kSchema])) validateVolatileSchema(schema.inner, [...path, "*"], true, seen);
  if (schema.list) for (let index = 0; index < schema.list.length; index++) validateVolatileSchema(schema.list[index], [...path, String(index)], true, seen);
}
Schema.extend = function extend(type, resolve3) {
  resolvers[type] = resolve3;
};
Schema.resolve = function resolve(data, schema, options = {}, strict = false) {
  if (!schema) return [data];
  if (!options[checkedVolatile]) {
    validateVolatileSchema(schema, options.path);
    options = {
      ...options,
      [checkedVolatile]: true
    };
  }
  if (schema.meta?.volatile) {
    const inner = Schema(schema);
    inner.meta = {
      ...schema.meta,
      volatile: false
    };
    const [value, adapted] = Schema.resolve(data, inner, options, strict);
    try {
      return [createVolatile(value), adapted];
    } catch (error) {
      throw new ValidationError(error instanceof Error ? error.message : String(error), options);
    }
  }
  if (options.ignore?.(data, schema)) return [data];
  if (isNullable(data) && schema.type !== "lazy") {
    if (schema.meta.required) throw new ValidationError(`missing required value`, options);
    let current = schema;
    let fallback = schema.meta.default;
    while (current?.type === "intersect" && isNullable(fallback)) {
      current = current.list[0];
      fallback = current?.meta.default;
    }
    if (isNullable(fallback)) return [data];
    data = clone(fallback);
  }
  const callback = resolvers[schema.type];
  if (!callback) throw new ValidationError(`unsupported type "${schema.type}"`, options);
  try {
    return callback(data, schema, options, strict);
  } catch (error) {
    if (!schema.meta.loose) throw error;
    return [schema.meta.default];
  }
};
Schema.from = function from(source) {
  if (isNullable(source)) return Schema.any();
  else if ([
    "string",
    "number",
    "boolean"
  ].includes(typeof source)) return Schema.const(source).required();
  else if (source[kSchema]) return source;
  else if (typeof source === "function") switch (source) {
    case String:
      return Schema.string().required();
    case Number:
      return Schema.number().required();
    case Boolean:
      return Schema.boolean().required();
    case Function:
      return Schema.function().required();
    default:
      return Schema.is(source).required();
  }
  else throw new TypeError(`cannot infer schema from ${source}`);
};
Schema.lazy = function lazy(builder) {
  const toJSON2 = () => {
    if (!schema.inner[kSchema]) {
      schema.inner = schema.builder();
      schema.inner.meta = {
        ...schema.meta,
        ...schema.inner.meta
      };
    }
    return schema.inner.toJSON();
  };
  const schema = new Schema({
    type: "lazy",
    builder,
    inner: { toJSON: toJSON2 }
  });
  return schema;
};
Schema.natural = function natural() {
  return Schema.number().step(1).min(0);
};
Schema.percent = function percent() {
  return Schema.number().step(0.01).min(0).max(1).role("slider");
};
Schema.date = function date() {
  return Schema.union([Schema.is(Date), Schema.transform(Schema.string().role("datetime"), (value, options) => {
    const date2 = new Date(value);
    if (isNaN(+date2)) throw new ValidationError(`invalid date "${value}"`, options);
    return date2;
  }, true)]);
};
Schema.regExp = function regExp(flag = "") {
  return Schema.union([Schema.is(RegExp), Schema.transform(Schema.string().role("regexp", { flag }), (value, options) => {
    try {
      return new RegExp(value, flag);
    } catch (e) {
      throw new ValidationError(e.message, options);
    }
  }, true)]);
};
Schema.arrayBuffer = function arrayBuffer(encoding) {
  return Schema.union([
    Schema.is(ArrayBuffer),
    Schema.is(SharedArrayBuffer),
    Schema.transform(Schema.any(), (value, options) => {
      if (Binary.isSource(value)) return Binary.fromSource(value);
      throw new ValidationError(`expected ArrayBufferSource but got ${value}`, options);
    }, true),
    ...encoding ? [Schema.transform(Schema.string(), (value, options) => {
      try {
        return encoding === "base64" ? Binary.fromBase64(value) : Binary.fromHex(value);
      } catch (e) {
        throw new ValidationError(e.message, options);
      }
    }, true)] : []
  ]);
};
Schema.extend("lazy", (data, schema, options, strict) => {
  if (!schema.inner[kSchema]) {
    schema.inner = schema.builder();
    schema.inner.meta = {
      ...schema.meta,
      ...schema.inner.meta
    };
    validateVolatileSchema(schema.inner, options.path, true);
  }
  return Schema.resolve(data, schema.inner, options, strict);
});
Schema.extend("any", (data) => {
  return [data];
});
Schema.extend("never", (data, _, options) => {
  throw new ValidationError(`expected nullable but got ${data}`, options);
});
Schema.extend("const", (data, { value }, options) => {
  if (deepEqual(data, value)) return [value];
  throw new ValidationError(`expected ${value} but got ${data}`, options);
});
function checkWithinRange(data, meta, description, options, skipMin = false) {
  const { max = Infinity, min = -Infinity } = meta;
  if (data > max) throw new ValidationError(`expected ${description} <= ${max} but got ${data}`, options);
  if (data < min && !skipMin) throw new ValidationError(`expected ${description} >= ${min} but got ${data}`, options);
}
Schema.extend("string", (data, { meta }, options) => {
  if (typeof data !== "string") throw new ValidationError(`expected string but got ${data}`, options);
  if (meta.pattern) {
    const regexp = new RegExp(meta.pattern.source, meta.pattern.flags);
    if (!regexp.test(data)) throw new ValidationError(`expect string to match regexp ${regexp}`, options);
  }
  checkWithinRange(data.length, meta, "string length", options);
  return [data];
});
function decimalShift(data, digits) {
  const str = data.toString();
  if (str.includes("e")) return data * Math.pow(10, digits);
  const index = str.indexOf(".");
  if (index === -1) return data * Math.pow(10, digits);
  const frac = str.slice(index + 1);
  const integer = str.slice(0, index);
  if (frac.length <= digits) return +(integer + frac.padEnd(digits, "0"));
  return +(integer + frac.slice(0, digits) + "." + frac.slice(digits));
}
function isMultipleOf(data, min, step) {
  step = Math.abs(step);
  if (!/^\d+\.\d+$/.test(step.toString())) return (data - min) % step === 0;
  const index = step.toString().indexOf(".");
  const digits = step.toString().slice(index + 1).length;
  return Math.abs(decimalShift(data, digits) - decimalShift(min, digits)) % decimalShift(step, digits) === 0;
}
Schema.extend("number", (data, { meta }, options) => {
  if (typeof data !== "number") throw new ValidationError(`expected number but got ${data}`, options);
  checkWithinRange(data, meta, "number", options);
  const { step } = meta;
  if (step && !isMultipleOf(data, meta.min ?? 0, step)) throw new ValidationError(`expected number multiple of ${step} but got ${data}`, options);
  return [data];
});
Schema.extend("boolean", (data, _, options) => {
  if (typeof data === "boolean") return [data];
  throw new ValidationError(`expected boolean but got ${data}`, options);
});
Schema.extend("bitset", (data, { bits, meta }, options) => {
  let value = 0, keys = [];
  if (typeof data === "number") {
    value = data;
    for (const key in bits) if (data & bits[key]) keys.push(key);
  } else if (Array.isArray(data)) {
    keys = data;
    for (const key of keys) {
      if (typeof key !== "string") throw new ValidationError(`expected string but got ${key}`, options);
      if (key in bits) value |= bits[key];
    }
  } else throw new ValidationError(`expected number or array but got ${data}`, options);
  if (value === meta.default) return [value];
  return [value, keys];
});
Schema.extend("function", (data, _, options) => {
  if (typeof data === "function") return [data];
  throw new ValidationError(`expected function but got ${data}`, options);
});
Schema.extend("is", (data, { constructor }, options) => {
  if (typeof constructor === "function") {
    if (data instanceof constructor) return [data];
    throw new ValidationError(`expected ${constructor.name} but got ${data}`, options);
  } else {
    if (isNullable(data)) throw new ValidationError(`expected ${constructor} but got ${data}`, options);
    let prototype = Object.getPrototypeOf(data);
    while (prototype) {
      if (prototype.constructor?.name === constructor) return [data];
      prototype = Object.getPrototypeOf(prototype);
    }
    throw new ValidationError(`expected ${constructor} but got ${data}`, options);
  }
});
function property(data, key, schema, options) {
  try {
    const [value, adapted] = Schema.resolve(data[key], schema, {
      ...options,
      path: [...options.path || [], key]
    });
    if (adapted !== void 0) data[key] = adapted;
    return value;
  } catch (e) {
    if (!options?.autofix) throw e;
    delete data[key];
    return schema.meta.volatile ? createVolatile(schema.meta.default) : schema.meta.default;
  }
}
Schema.extend("array", (data, { inner, meta }, options) => {
  if (!Array.isArray(data)) throw new ValidationError(`expected array but got ${data}`, options);
  checkWithinRange(data.length, meta, "array length", options, !isNullable(inner.meta.default));
  return [data.map((_, index) => property(data, index, inner, options))];
});
Schema.extend("dict", (data, { inner, sKey }, options, strict) => {
  if (!isPlainObject(data)) throw new ValidationError(`expected object but got ${data}`, options);
  const result = {};
  for (const key in data) {
    let rKey;
    try {
      rKey = Schema.resolve(key, sKey, options)[0];
    } catch (error) {
      if (strict) continue;
      throw error;
    }
    result[rKey] = property(data, key, inner, options);
    data[rKey] = data[key];
    if (key !== rKey) delete data[key];
  }
  return [result];
});
Schema.extend("tuple", (data, { list }, options, strict) => {
  if (!Array.isArray(data)) throw new ValidationError(`expected array but got ${data}`, options);
  const result = list.map((inner, index) => property(data, index, inner, options));
  if (strict) return [result];
  result.push(...data.slice(list.length));
  return [result];
});
function merge(result, data) {
  for (const key in data) {
    if (key in result) continue;
    result[key] = data[key];
  }
}
Schema.extend("object", (data, { dict }, options, strict) => {
  if (!isPlainObject(data)) throw new ValidationError(`expected object but got ${data}`, options);
  const result = {};
  for (const key in dict) {
    const value = property(data, key, dict[key], options);
    if (!isNullable(value) || key in data) result[key] = value;
  }
  if (!strict) merge(result, data);
  return [result];
});
Schema.extend("union", (data, { list, toString: toString2 }, options, strict) => {
  const messages = [];
  for (const inner of list) try {
    return Schema.resolve(data, inner, options, strict);
  } catch (error) {
    messages.push(error);
  }
  throw new ValidationError(`expected ${toString2()} but got ${JSON.stringify(data)}`, options);
});
Schema.extend("intersect", (data, { list, toString: toString2 }, options, strict) => {
  if (!list.length) return [data];
  let result;
  for (const inner of list) {
    const value = Schema.resolve(data, inner, options, true)[0];
    if (isNullable(value)) continue;
    if (isNullable(result)) result = value;
    else if (typeof result !== typeof value) throw new ValidationError(`expected ${toString2()} but got ${JSON.stringify(data)}`, options);
    else if (typeof value === "object") merge(result ??= {}, value);
    else if (result !== value) throw new ValidationError(`expected ${toString2()} but got ${JSON.stringify(data)}`, options);
  }
  if (!strict && isPlainObject(data)) merge(result, data);
  return [result];
});
Schema.extend("transform", (data, { inner, callback, preserve }, options) => {
  const [result, adapted = data] = Schema.resolve(data, inner, options, true);
  if (preserve) return [callback(result)];
  else return [callback(result), callback(adapted)];
});
var formatters = {};
function defineMethod(name2, keys, format) {
  formatters[name2] = format;
  Object.assign(Schema, { [name2](...args) {
    const schema = new Schema({ type: name2 });
    keys.forEach((key, index) => {
      switch (key) {
        case "sKey":
          schema.sKey = args[index] ?? Schema.string();
          break;
        case "inner":
          schema.inner = Schema.from(args[index]);
          break;
        case "list":
          schema.list = args[index].map(Schema.from);
          break;
        case "dict":
          schema.dict = mapValues(args[index], Schema.from);
          break;
        case "bits":
          schema.bits = {};
          for (const key2 in args[index]) {
            if (typeof args[index][key2] !== "number") continue;
            schema.bits[key2] = args[index][key2];
          }
          break;
        case "callback": {
          const callback = schema.callback = args[index];
          callback["toJSON"] ||= () => callback.toString();
          break;
        }
        case "constructor": {
          const constructor = schema.constructor = args[index];
          if (typeof constructor === "function") constructor["toJSON"] ||= () => constructor["name"];
          break;
        }
        default:
          schema[key] = args[index];
      }
    });
    if (name2 === "object" || name2 === "dict") schema.meta.default = {};
    else if (name2 === "array" || name2 === "tuple") schema.meta.default = [];
    else if (name2 === "bitset") schema.meta.default = 0;
    return schema;
  } });
}
defineMethod("is", ["constructor"], ({ constructor }) => {
  if (typeof constructor === "function") return constructor.name;
  else return constructor;
});
defineMethod("any", [], () => "any");
defineMethod("never", [], () => "never");
defineMethod("const", ["value"], ({ value }) => typeof value === "string" ? JSON.stringify(value) : value);
defineMethod("string", [], () => "string");
defineMethod("number", [], () => "number");
defineMethod("boolean", [], () => "boolean");
defineMethod("bitset", ["bits"], () => "bitset");
defineMethod("function", [], () => "function");
defineMethod("array", ["inner"], ({ inner }) => `${inner.toString(true)}[]`);
defineMethod("dict", ["inner", "sKey"], ({ inner, sKey }) => `{ [key: ${sKey.toString()}]: ${inner.toString()} }`);
defineMethod("tuple", ["list"], ({ list }) => `[${list.map((inner) => inner.toString()).join(", ")}]`);
defineMethod("object", ["dict"], ({ dict }) => {
  if (Object.keys(dict).length === 0) return "{}";
  return `{ ${Object.entries(dict).map(([key, inner]) => {
    return `${key}${inner.meta.required ? "" : "?"}: ${inner.toString()}`;
  }).join(", ")} }`;
});
defineMethod("union", ["list"], ({ list }, inline) => {
  const result = list.map(({ toString: format }) => format()).join(" | ");
  return inline ? `(${result})` : result;
});
defineMethod("intersect", ["list"], ({ list }) => {
  return `${list.map((inner) => inner.toString(true)).join(" & ")}`;
});
defineMethod("transform", [
  "inner",
  "callback",
  "preserve"
], ({ inner }, isInner) => inner.toString(isInner));

// src/bypass.ts
var NO_PROXY_NAMES = ["no_proxy", "NO_PROXY"];
var DEFAULT_VENDOR_BYPASS = [
  "localhost",
  "127.0.0.1",
  "::1",
  "[::1]",
  "*.local",
  "api.minimaxi.com",
  "api.minimax.io",
  "api.minimax.chat",
  "spark-api-open.xf-yun.com",
  "maas-api.cn-huabei-1.xf-yun.com",
  "copilot.tencent.com",
  "codebuddy.cn",
  "www.codebuddy.cn",
  "apihub.agnes-ai.cn",
  "token.sensenova.cn",
  "api.deepseek.com",
  "chat.deepseek.com",
  "open.bigmodel.cn",
  "api.moonshot.cn",
  "api.kimi.com",
  "api.xiaomimimo.com",
  "token-plan.cn-beijing.maas.aliyuncs.com",
  "api.z.ai",
  "api.ant-ling.com",
  "www.workbuddy.ai",
  "workbuddy.ai"
];
function splitEntries(value) {
  if (value === void 0 || value === null) return [];
  return value.split(/[,\s]+/).map((entry) => entry.trim()).filter((entry) => entry !== "");
}
function normalizeEntry(entry) {
  return entry.toLowerCase().replace(/^\*?\./, "").replace(/\.$/, "");
}
function mergeBypassList(existing, additions = DEFAULT_VENDOR_BYPASS) {
  const merged = [];
  const seen = /* @__PURE__ */ new Set();
  for (const entry of [...splitEntries(existing), ...additions]) {
    const key = normalizeEntry(entry);
    if (key === "" || seen.has(key)) continue;
    seen.add(key);
    merged.push(entry);
  }
  return merged.join(",");
}
function entryMatchesHost(entry, host) {
  const normalizedHost = host.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  const trimmed = entry.trim().toLowerCase();
  if (trimmed === "") return false;
  if (trimmed === "*") return true;
  const candidate = trimmed.replace(/^\*?\./, "").replace(/\.$/, "");
  if (candidate === "") return false;
  return normalizedHost === candidate || normalizedHost.endsWith(`.${candidate}`);
}
function bypassesProxy(noProxy, url) {
  let parsed;
  try {
    parsed = url instanceof URL ? url : new URL(url);
  } catch {
    return false;
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  const port = parsed.port !== "" ? parsed.port : parsed.protocol === "https:" ? "443" : "80";
  for (const raw of splitEntries(noProxy)) {
    const entry = raw.toLowerCase();
    if (entry === "") continue;
    if (entry === "*") return true;
    const colon = entry.lastIndexOf(":");
    if (colon !== -1 && !entry.endsWith("]")) {
      const entryHost = entry.slice(0, colon);
      const entryPort = entry.slice(colon + 1);
      if (entryPort !== port) continue;
      if (entryMatchesHost(entryHost, host)) return true;
      continue;
    }
    if (entryMatchesHost(entry, host)) return true;
  }
  return false;
}
function writeBypassEnv(env, list) {
  const previous = /* @__PURE__ */ new Map();
  for (const name2 of NO_PROXY_NAMES) {
    previous.set(name2, env[name2]);
    env[name2] = list;
  }
  return () => {
    for (const [name2, value] of previous) {
      if (value === void 0) Reflect.deleteProperty(env, name2);
      else env[name2] = value;
    }
  };
}

// src/host.ts
import { createRequire } from "node:module";
import { dirname, join, resolve as resolve2, sep } from "node:path";
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
function hostPathExists(p) {
  if (existsSync(p)) return true;
  let current = resolve2(p);
  for (; ; ) {
    const parent = dirname(current);
    if (parent === current) return false;
    if (parent.endsWith(".asar")) return existsSync(parent);
    current = parent;
  }
}
var HOST_MODULES_CANDIDATES = [
  join("resources", "app.asar", "dsh", "node_modules"),
  join("resources", "app", "dsh", "node_modules"),
  join("resources", "app", "node_modules")
];
function modulesRootFromPath(p) {
  const normalized = resolve2(p);
  const segments = normalized.split(/[\\/]/);
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    if (segments[i]?.toLowerCase() === "node_modules") {
      return segments.slice(0, i + 1).join(sep);
    }
  }
  return void 0;
}
function resolveHostModulesRoot(installAnchor) {
  if (installAnchor === void 0 || installAnchor === "") return void 0;
  const candidate = modulesRootFromPath(installAnchor);
  if (candidate === void 0) return void 0;
  return hostPathExists(candidate) ? candidate : void 0;
}
function locateHostModulesRoot(installAnchor) {
  const fromAnchor = resolveHostModulesRoot(installAnchor);
  if (fromAnchor !== void 0) return fromAnchor;
  for (const arg of process.argv) {
    const candidate = modulesRootFromPath(arg);
    if (candidate === void 0) continue;
    if (hostPathExists(candidate)) return candidate;
  }
  const execDir = dirname(process.execPath);
  for (const relative of HOST_MODULES_CANDIDATES) {
    const candidate = join(execDir, relative);
    if (hostPathExists(candidate)) return candidate;
  }
  const devCandidate = join(execDir, "app", "node_modules");
  if (hostPathExists(devCandidate)) return devCandidate;
  return void 0;
}
function hostRequire(installAnchor) {
  const root = locateHostModulesRoot(installAnchor);
  if (root === void 0) return void 0;
  const anchor = join(root, "@deepseek-ai", "dsh", "lib", "bin.js");
  const base = hostPathExists(anchor) ? anchor : join(root, "noop.js");
  return createRequire(base);
}
async function loadHostHttpProxy(installAnchor) {
  const require2 = hostRequire(installAnchor);
  if (require2 === void 0) return void 0;
  try {
    const resolved = require2.resolve("@deepseek-ai/dsh-http-proxy");
    const module = await import(pathToFileURL(resolved).href);
    const install = module.installProxyFromEnvironment;
    if (typeof install !== "function") return void 0;
    return { installProxyFromEnvironment: install };
  } catch {
    return void 0;
  }
}
async function loadHostLaunchEnvironment(installAnchor) {
  const require2 = hostRequire(installAnchor);
  if (require2 === void 0) return void 0;
  try {
    const resolved = require2.resolve("@deepseek-ai/dsh-launch-environment");
    const module = await import(pathToFileURL(resolved).href);
    const create = module.createLaunchEnvironmentSnapshot;
    if (typeof create !== "function") return void 0;
    return { createLaunchEnvironmentSnapshot: create };
  } catch {
    return void 0;
  }
}

// src/diagnostics.ts
var VENDOR_PROBES = [
  "https://copilot.tencent.com/v2/chat/completions",
  "https://www.codebuddy.cn/v2/chat/completions",
  "https://api.deepseek.com/models",
  "https://api.moonshot.cn/v1/chat/completions",
  "https://api.kimi.com/v1/chat/completions",
  "https://open.bigmodel.cn/api/paas/v4/chat/completions",
  "https://www.workbuddy.ai/v2/chat/completions"
];
var CONTROL_PROBES = [
  "https://api.github.com/repos",
  "https://registry.npmjs.org/",
  "https://api.openai.com/v1/models"
];
function probeRoutes(routeFor, noProxy, urls = [...VENDOR_PROBES]) {
  return urls.map((url) => {
    const parsed = new URL(url);
    const bypassed = bypassesProxy(noProxy, parsed);
    let proxied;
    let proxy;
    if (routeFor !== void 0) {
      const route = routeFor(parsed);
      proxied = route.proxied;
      proxy = route.proxy;
    } else {
      proxied = !bypassed;
    }
    const result = { url, proxied, bypassed };
    if (proxy !== void 0) result.proxy = proxy;
    return result;
  });
}
async function collectDiagnostics(ctx, noProxy, applied, entries, hostProxyFound) {
  const profileContext = ctx.get("profileContext");
  const hostProxy = await loadHostHttpProxy(profileContext?.installAnchor);
  const routeFor = hostProxy?.proxyRouteFor;
  const vendorProbes = probeRoutes(routeFor, noProxy, VENDOR_PROBES);
  const controlProbes = probeRoutes(routeFor, noProxy, CONTROL_PROBES);
  const vendorLeaking = vendorProbes.filter((p) => p.proxied);
  const controlBroken = controlProbes.filter((p) => !p.proxied);
  let note;
  if (!applied) note = "\u63D2\u4EF6\u5C1A\u672A\u6267\u884C\uFF1A\u5382\u5546\u8BF7\u6C42\u4ECD\u5728\u8D70\u672C\u5730\u4EE3\u7406\u3002";
  else if (!hostProxyFound)
    note = "\u53EA\u4FEE\u4E86\u73AF\u5883\u53D8\u91CF\uFF1A\u5BBF\u4E3B dispatcher \u672A\u66F4\u6362\uFF0C\u5BBF\u4E3B fetch \u4ECD\u6309\u65E7\u7B56\u7565\u8DEF\u7531\u3002";
  else if (vendorLeaking.length > 0)
    note = `\u4ECD\u6709 ${vendorLeaking.length} \u4E2A\u5382\u5546 URL \u8D70\u4EE3\u7406\uFF1A${vendorLeaking.map((p) => p.url).join(", ")}`;
  else if (controlBroken.length > 0)
    note = `\u5382\u5546\u5DF2\u76F4\u8FDE\uFF0C\u4F46 ${controlBroken.length} \u4E2A\u5BF9\u7167\u7AD9\u70B9\u4E0D\u518D\u8D70\u4EE3\u7406\uFF1A${controlBroken.map((p) => p.url).join(", ")}`;
  else note = "\u5382\u5546 API \u5168\u90E8\u76F4\u8FDE\uFF0C\u5BF9\u7167\u7AD9\u70B9\u4ECD\u8D70\u4EE3\u7406\u3002";
  return {
    applied,
    entries,
    noProxy,
    httpProxy: process.env.HTTP_PROXY ?? process.env.http_proxy ?? "",
    httpsProxy: process.env.HTTPS_PROXY ?? process.env.https_proxy ?? "",
    hostProxyFound,
    vendorProbes,
    controlProbes,
    note
  };
}
function registerDiagnostics(ctx, getState) {
  ctx.tools.register({
    name: "tool_vendor_bypass_status",
    description: '\u8BCA\u65AD\u5382\u5546 API \u7684\u4EE3\u7406\u8DEF\u7531\uFF1A\u8BFB\u5BBF\u4E3B\u8FDB\u7A0B\u5F53\u524D\u751F\u6548\u7684 NO_PROXY \u4E0E dsh-http-proxy \u7684 proxyRouteFor \u5224\u5B9A\uFF0C\u5217\u51FA\u5382\u5546 URL\uFF08copilot.tencent.com / api.deepseek.com / api.moonshot.cn ...\uFF09\u4E0E\u5BF9\u7167 URL\uFF08github / npm / api.openai.com\uFF09\u5404\u81EA\u662F\u5426\u8D70\u672C\u5730\u4EE3\u7406\u3002\u7528\u4E8E\u786E\u8BA4"\u5382\u5546\u76F4\u8FDE\u3001GitHub \u4ECD\u8D70\u4EE3\u7406"\u662F\u5426\u771F\u7684\u751F\u6548\u3002',
    parameters: {
      refresh: {
        type: "boolean",
        description: "\u4E3A true \u65F6\u91CD\u65B0\u91C7\u96C6\uFF08\u9ED8\u8BA4\u5C31\u662F\u5B9E\u65F6\u91C7\u96C6\uFF09\u3002"
      }
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        required: [
          "applied",
          "entries",
          "noProxy",
          "httpProxy",
          "httpsProxy",
          "hostProxyFound",
          "vendorProbes",
          "controlProbes",
          "note"
        ],
        properties: {
          applied: { type: "boolean" },
          entries: { type: "number" },
          noProxy: { type: "string" },
          httpProxy: { type: "string" },
          httpsProxy: { type: "string" },
          hostProxyFound: { type: "boolean" },
          vendorProbes: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["url", "proxied", "bypassed"],
              properties: {
                url: { type: "string" },
                proxied: { type: "boolean" },
                bypassed: { type: "boolean" },
                proxy: { type: "string" }
              }
            }
          },
          controlProbes: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["url", "proxied", "bypassed"],
              properties: {
                url: { type: "string" },
                proxied: { type: "boolean" },
                bypassed: { type: "boolean" },
                proxy: { type: "string" }
              }
            }
          },
          note: { type: "string" }
        }
      },
      // ⚠️ 宿主（dsh-tools）的工具形状是：
      //   output: { schema, render }   ← render 在 output **里面**
      //   execute(...)                  ← execute 在 output **外面**
      // 参照 plugins/dsh-tool-toggle/src/index.ts:698-853。宿主校验
      // `typeof output.render !== "function"`，render 放错位置会抛
      // `must declare output { schema, render, presentationMeta? }` → fiber failed。
      render(_args, value) {
        const line = (p) => `  ${p.proxied ? "\u8D70\u4EE3\u7406" : "\u76F4\u8FDE  "} ${p.url}${p.proxy ? `  \u2192 ${p.proxy}` : ""}`;
        return [
          {
            type: "text",
            text: [
              `\u5382\u5546 API \u7ED5\u8FC7\uFF1A${value.applied ? "\u5DF2\u751F\u6548" : "\u672A\u751F\u6548"}\uFF08${value.entries} \u6761\u89C4\u5219\uFF09`,
              `NO_PROXY=${value.noProxy || "(\u7A7A)"}`,
              `HTTP_PROXY=${value.httpProxy || "(\u7A7A)"}  HTTPS_PROXY=${value.httpsProxy || "(\u7A7A)"}`,
              "",
              "\u5382\u5546\u63A2\u9488\uFF08\u671F\u671B\u5168\u90E8\u76F4\u8FDE\uFF09:",
              ...value.vendorProbes.map(line),
              "",
              "\u5BF9\u7167\u63A2\u9488\uFF08\u671F\u671B\u4ECD\u8D70\u4EE3\u7406\uFF09:",
              ...value.controlProbes.map(line),
              "",
              value.note
            ].join("\n")
          }
        ];
      }
    },
    async execute(_args, _exec) {
      const state2 = getState();
      return await collectDiagnostics(
        ctx,
        state2.list || process.env.NO_PROXY || process.env.no_proxy || "",
        state2.applied,
        state2.entries,
        state2.hostProxyFound
      );
    }
  });
}

// src/index.ts
var name = "@dsh-external/dsh-vendor-bypass";
var inject = ["tools"];
var Config = Schema.object({
  enabled: Schema.boolean().default(true).description("\u662F\u5426\u542F\u7528\u5382\u5546 API \u76F4\u8FDE\uFF08\u7ED5\u8FC7\u672C\u5730\u4EE3\u7406\uFF09"),
  extraBypass: Schema.array(Schema.string()).default([]).description("\u989D\u5916\u8FFD\u52A0\u7684\u7ED5\u8FC7\u6761\u76EE\uFF0C\u4F8B\u5982 api.example.com"),
  vendorBypass: Schema.array(Schema.string()).required(false).description("\u8986\u76D6\u5185\u7F6E\u7684\u9ED8\u8BA4\u5382\u5546\u6E05\u5355\uFF08\u7559\u7A7A\u5219\u7528\u5185\u7F6E\u6E05\u5355\uFF09"),
  listFile: Schema.string().required(false).description("\u5382\u5546\u6E05\u5355\u6587\u4EF6\u8DEF\u5F84\uFF1B\u6BCF\u884C\u6216\u9017\u53F7\u5206\u9694\u4E00\u6761")
});
var state = {
  applied: false,
  list: "",
  entries: 0,
  hostProxyFound: false
};
async function readListFile(path) {
  try {
    const { readFile } = await import("node:fs/promises");
    const text = await readFile(path, "utf8");
    const entries = text.split(/[\r\n,]+/).map((entry) => entry.trim()).filter((entry) => entry !== "" && !entry.startsWith("#"));
    return entries.length > 0 ? entries : void 0;
  } catch {
    return void 0;
  }
}
async function resolveBypassList(env, config = {}) {
  const existing = env.no_proxy ?? env.NO_PROXY;
  const fileEntries = config.listFile === void 0 ? void 0 : await readListFile(config.listFile);
  const base = config.vendorBypass !== void 0 ? config.vendorBypass : fileEntries !== void 0 ? fileEntries : [...DEFAULT_VENDOR_BYPASS];
  return mergeBypassList(existing, [...base, ...config.extraBypass ?? []]);
}
function buildSnapshot(env, create) {
  const values = {};
  for (const [name2, value] of Object.entries(env)) {
    if (value !== void 0) values[name2] = value;
  }
  return create([{ source: "process", values }]);
}
async function applyVendorBypass(env, config, install, create) {
  const list = await resolveBypassList(env, config);
  writeBypassEnv(env, list);
  if (install !== void 0) {
    const snapshot2 = create === void 0 ? void 0 : buildSnapshot(env, create);
    await install(snapshot2 ?? env, (message) => {
      process.stderr.write(`[dsh-vendor-bypass] ${message}
`);
    });
  }
  state.applied = true;
  state.list = list;
  state.entries = splitEntries(list).length;
  return list;
}
function currentState() {
  return { ...state };
}
function normalizeConfig(config) {
  const raw = config ?? {};
  const enabled = raw.enabled === void 0 ? true : raw.enabled;
  const extraBypass = Array.isArray(raw.extraBypass) ? raw.extraBypass : [];
  const vendorBypass = Array.isArray(raw.vendorBypass) && raw.vendorBypass.length > 0 ? raw.vendorBypass : void 0;
  const listFile = typeof raw.listFile === "string" && raw.listFile !== "" ? raw.listFile : void 0;
  return { enabled, extraBypass, vendorBypass, listFile };
}
var apply = async (ctx, config) => {
  const resolved = normalizeConfig(config);
  if (!resolved.enabled) {
    ctx.logger.info("[dsh-vendor-bypass] \u5DF2\u7981\u7528\uFF0C\u4E0D\u505A\u4EFB\u4F55\u6539\u52A8");
    return;
  }
  registerDiagnostics(ctx, () => currentState());
  const profileContext = ctx.get("profileContext");
  const installAnchor = profileContext?.installAnchor;
  const [hostProxy, hostLaunchEnv] = await Promise.all([
    loadHostHttpProxy(installAnchor),
    loadHostLaunchEnvironment(installAnchor)
  ]);
  state.hostProxyFound = hostProxy !== void 0;
  if (hostProxy === void 0) {
    const list2 = await applyVendorBypass(process.env, resolved);
    ctx.logger.warn(
      `[dsh-vendor-bypass] \u672A\u80FD\u5B9A\u4F4D\u5BBF\u4E3B\u7684 dsh-http-proxy\uFF0C\u53EA\u4FEE\u4E86\u73AF\u5883\u53D8\u91CF\uFF1B\u5BBF\u4E3B fetch \u7684 dispatcher \u672A\u66F4\u6362\u3002\u6E05\u5355 ${list2.split(",").length} \u6761\uFF1A${list2}`
    );
    return;
  }
  const list = await applyVendorBypass(
    process.env,
    resolved,
    hostProxy.installProxyFromEnvironment,
    hostLaunchEnv?.createLaunchEnvironmentSnapshot
  );
  ctx.logger.info(
    `[dsh-vendor-bypass] \u5382\u5546 API \u76F4\u8FDE\u5DF2\u751F\u6548\uFF1A${list.split(",").length} \u6761\u7ED5\u8FC7\u89C4\u5219\uFF08\u5BBF\u4E3B dsh-http-proxy \u5DF2\u91CD\u88C5 dispatcher\uFF09`
  );
};
export {
  Config,
  DEFAULT_VENDOR_BYPASS,
  HOST_MODULES_CANDIDATES,
  apply,
  applyVendorBypass,
  buildSnapshot,
  bypassesProxy,
  currentState,
  hostPathExists,
  hostRequire,
  inject,
  loadHostHttpProxy,
  loadHostLaunchEnvironment,
  locateHostModulesRoot,
  mergeBypassList,
  modulesRootFromPath,
  name,
  normalizeConfig,
  resolveBypassList,
  resolveHostModulesRoot,
  splitEntries,
  writeBypassEnv
};
