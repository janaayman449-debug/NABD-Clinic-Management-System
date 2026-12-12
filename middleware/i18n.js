'use strict';

/**
 * Localization middleware.
 *
 * Two complementary layers:
 *   - semantic keys (`t('nav.overview')`) for navigation, shared chrome,
 *     backend messages and client-side strings;
 *   - a generated phrase catalog (`tt('Any static page copy')`) for the long
 *     tail of page copy. `tt()` also refuses unfamiliar text, so patient names,
 *     notes and other dynamic data are never translated.
 *
 * Language resolution order:
 *   1. explicit ?lang= query parameter (persisted to the session/user)
 *   2. session language chosen earlier
 *   3. the signed-in user's saved preference
 *   4. English
 */
const dictionaries = {
  en: require('../locales/en'),
  ar: require('../locales/ar')
};
const phraseDictionaries = {
  en: require('../locales/phrases.en'),
  ar: require('../locales/phrases.ar')
};
const helpers = require('../utils/helpers');
const { CURRENCY } = require('../config/constants');

const SUPPORTED = Object.keys(dictionaries);
const missingKeys = new Set();
const missingPhrases = new Set();

const HTML_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  mdash: '\u2014', ndash: '\u2013', middot: '\u00b7', hellip: '\u2026',
  rarr: '\u2192', larr: '\u2190', copy: '\u00a9'
};

const DAY_NAMES_AR = {
  Sunday: 'الأحد',
  Monday: 'الاثنين',
  Tuesday: 'الثلاثاء',
  Wednesday: 'الأربعاء',
  Thursday: 'الخميس',
  Friday: 'الجمعة',
  Saturday: 'السبت'
};

function decodeEntities(value) {
  return String(value || '').replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, body) => {
    if (body[0] === '#') {
      const hex = body[1] === 'x' || body[1] === 'X';
      const code = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    const key = body.toLowerCase();
    return Object.prototype.hasOwnProperty.call(HTML_ENTITIES, key) ? HTML_ENTITIES[key] : match;
  });
}

function normalisePhrase(value) {
  return decodeEntities(value).replace(/[\t\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
}

const phraseLookup = {
  ar: new Map(Object.entries(phraseDictionaries.ar).map(([key, value]) => [normalisePhrase(key), value]))
};

function normalise(value) {
  const lang = String(value || '').toLowerCase().slice(0, 2);
  return SUPPORTED.includes(lang) ? lang : null;
}

function humanizeKey(key) {
  const tail = String(key || '').split('.').pop() || String(key || '');
  return tail
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^./, (char) => char.toUpperCase());
}

function interpolate(text, vars) {
  if (!vars || typeof vars !== 'object') return text;
  return String(text).replace(/\{(\w+)\}/g, (_, name) => {
    if (vars[name] === undefined || vars[name] === null) return `{${name}}`;
    return String(vars[name]);
  });
}

function translator(lang) {
  const dictionary = dictionaries[lang] || dictionaries.en;
  const fallback = dictionaries.en;
  return (key, defaultText = '', vars = undefined) => {
    let text;
    if (Object.prototype.hasOwnProperty.call(dictionary, key)) {
      text = dictionary[key];
    } else if (Object.prototype.hasOwnProperty.call(fallback, key)) {
      text = fallback[key];
      if (lang !== 'en' && process.env.NODE_ENV !== 'production') {
        const miss = `${lang}:${key}`;
        if (!missingKeys.has(miss)) {
          missingKeys.add(miss);
          console.warn(`[i18n] Missing ${lang} translation for ${key}`);
        }
      }
    } else {
      text = defaultText || humanizeKey(key);
      if (process.env.NODE_ENV !== 'production') {
        const miss = `en:${key}`;
        if (!missingKeys.has(miss)) {
          missingKeys.add(miss);
          console.warn(`[i18n] Missing translation key ${key}`);
        }
      }
    }
    return interpolate(text, vars);
  };
}

function exactPhrase(value) {
  const key = normalisePhrase(value);
  const translated = phraseLookup.ar.get(key);
  return translated !== undefined ? translated : value;
}

function phraseFragment(value) {
  const text = String(value === null || value === undefined ? '' : value).trim();
  if (!text) return text;
  const direct = exactPhrase(text);
  if (direct !== text) return direct;
  const capitalised = text.charAt(0).toUpperCase() + text.slice(1);
  const upper = exactPhrase(capitalised);
  return upper !== capitalised ? upper : text;
}

function isolate(value) {
  return `\u2068${String(value === null || value === undefined ? '' : value)}\u2069`;
}

function gatewayLabel(value) {
  const key = String(value || '').toLowerCase();
  if (key === 'sms') return 'الرسائل النصية';
  if (key === 'email') return 'البريد الإلكتروني';
  return phraseFragment(value);
}

function localizeEnglishDateTime(value, lang) {
  if (lang !== 'ar') return String(value);
  const source = String(value || '').replace(/\s+at\s+/i, ' ');
  const date = parseDate(source);
  if (!date) return String(value);
  const dayText = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
  }).format(date);
  if (!/\d{1,2}:\d{2}/.test(source)) return `يوم ${dayText}`;
  const timeText = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    hour: 'numeric', minute: '2-digit'
  }).format(date);
  return `يوم ${dayText} الساعة ${timeText}`;
}

function paymentMethodArabic(value) {
  const key = String(value || '').toLowerCase();
  if (key === 'cash') return 'نقدًا';
  if (key === 'card') return 'بالبطاقة';
  if (key === 'insurance') return 'بالتأمين';
  return phraseFragment(value);
}

function emailStatusArabic(value) {
  const key = String(value || '').toLowerCase();
  if (key === 'sent') return 'أُرسل';
  if (key === 'failed') return 'فشل';
  if (key === 'not_configured') return 'غير مهيأ';
  return phraseFragment(value);
}

/**
 * Backend messages that embed values cannot be exact catalog matches. These
 * anchored patterns translate only the fixed fragments and leave names,
 * filenames and numbers untouched.
 */
function translateBackendPattern(value, lang = 'ar') {
  const text = String(value === null || value === undefined ? '' : value);
  let match;

  if ((match = text.match(/^Must be at least (\d+) characters\.$/))) {
    return `يجب ألا يقل عن ${match[1]} أحرف.`;
  }
  if ((match = text.match(/^Must be at most (\d+) characters\.$/))) {
    return `يجب ألا يزيد عن ${match[1]} أحرف.`;
  }
  if ((match = text.match(/^(.+) account created for (.+)\.$/))) {
    return `تم إنشاء حساب ${phraseFragment(match[1])} لـ ${isolate(match[2])}.`;
  }
  if ((match = text.match(/^Appointment #(\d+) booked for (.+)\. A confirmation notification was processed\.$/))) {
    return `تم حجز الموعد #${match[1]} لـ ${isolate(match[2])}. تمت معالجة إشعار التأكيد.`;
  }
  if ((match = text.match(/^Welcome back, (.+)!$/))) {
    return `مرحبًا بعودتك، ${isolate(match[1])}!`;
  }
  if ((match = text.match(/^Backup created and validated: (.+)$/))) {
    return `تم إنشاء النسخة الاحتياطية والتحقق منها: ${isolate(match[1])}`;
  }
  if ((match = text.match(/^Database restored from (.+)\. A pre-restore safety backup was created first\.$/))) {
    return `تمت استعادة قاعدة البيانات من ${isolate(match[1])}. تم إنشاء نسخة أمان قبل الاستعادة أولًا.`;
  }
  if ((match = text.match(/^Restore failed: (.+)$/))) {
    return `فشلت الاستعادة: ${phraseFragment(match[1])}`;
  }
  if ((match = text.match(/^Invoice (.+) generated successfully\.$/))) {
    return `تم إنشاء الفاتورة ${isolate(match[1])} بنجاح.`;
  }
  if ((match = text.match(/^Claim (.+) marked (.+)\.?$/))) {
    return `تم تعليم المطالبة ${isolate(match[1])} كـ ${phraseFragment(match[2])}.`;
  }
  if ((match = text.match(/^Branch (.+) was created\.$/))) {
    return `تم إنشاء الفرع ${isolate(match[1])}.`;
  }
  if ((match = text.match(/^A matching patient already exists: (.+) \(ID #(\d+)\)\. The existing record was opened instead of creating a duplicate\.$/))) {
    return `يوجد مريض مطابق بالفعل: ${isolate(match[1])} (المعرّف #${match[2]}). تم فتح السجل الموجود بدلًا من إنشاء نسخة مكررة.`;
  }
  if ((match = text.match(/^(.+) was registered successfully\.$/))) {
    return `تم تسجيل ${isolate(match[1])} بنجاح.`;
  }
  if ((match = text.match(/^Your appointment is confirmed for (.+) at (.+)\. A mock confirmation was generated\.$/))) {
    return `تم تأكيد موعدك في ${isolate(match[1])} الساعة ${isolate(match[2])}. تم إنشاء تأكيد تجريبي.`;
  }
  if ((match = text.match(/^Your appointment was moved to (.+) at (.+)\.$/))) {
    return `تم نقل موعدك إلى ${isolate(match[1])} الساعة ${isolate(match[2])}.`;
  }
  if ((match = text.match(/^Change approved\. Record #(\d+) now contains the updated diagnosis and notes\.$/))) {
    return `تم اعتماد التغيير. أصبح السجل #${match[1]} يحتوي على التشخيص والملاحظات المحدثة.`;
  }
  if ((match = text.match(/^(.+): enter valid start and end times\.$/))) {
    return `${DAY_NAMES_AR[match[1]] || phraseFragment(match[1])}: أدخل أوقات بدء وانتهاء صالحة.`;
  }
  if ((match = text.match(/^(.+): the working window must be at least 30 minutes\.$/))) {
    return `${DAY_NAMES_AR[match[1]] || phraseFragment(match[1])}: يجب أن تكون فترة العمل 30 دقيقة على الأقل.`;
  }
  if ((match = text.match(/^Prescription (\d+): medication is required\.$/))) {
    return `الوصفة ${match[1]}: الدواء مطلوب.`;
  }
  if ((match = text.match(/^Prescription (\d+): dosage is required\.$/))) {
    return `الوصفة ${match[1]}: الجرعة مطلوبة.`;
  }
  if ((match = text.match(/^Prescription (\d+): duration is required\.$/))) {
    return `الوصفة ${match[1]}: المدة مطلوبة.`;
  }
  if ((match = text.match(/^Backup failed integrity validation: (.+)$/))) {
    return `فشل التحقق من سلامة النسخة الاحتياطية: ${phraseFragment(match[1])}`;
  }
  if ((match = text.match(/^The invoice already has payments of (.+)\. The new payable amount cannot be lower\.$/))) {
    return `الفاتورة لديها مدفوعات بقيمة ${match[1]} بالفعل. لا يمكن أن يكون المبلغ المستحق الجديد أقل.`;
  }
  if ((match = text.match(/^Invalid (.+) recipient address\.$/))) {
    return `عنوان ${phraseFragment(match[1])} للمستلم غير صالح.`;
  }
  if ((match = text.match(/^(.+) gateway unavailable \(simulated failure\)\.$/))) {
    return `بوابة ${gatewayLabel(match[1])} غير متاحة (فشل محاكى).`;
  }
  if ((match = text.match(/^A patient record already matches these details \(patient #(\d+)\)\. Please contact reception to link your account\.$/))) {
    return `يوجد سجل مريض مطابق بالفعل (المريض #${match[1]}). يرجى التواصل مع الاستقبال لربط حسابك.`;
  }

  /* Appointment notification messages. */
  if ((match = text.match(/^Hello (.+?), your appointment with Dr\. (.+?) is confirmed for (.+?)\. Please arrive 10 minutes early\. [—-] NABD Clinic$/))) {
    return `مرحبًا ${isolate(match[1])}، تم تأكيد موعدك مع د. ${isolate(match[2])} ${localizeEnglishDateTime(match[3], lang)}. يرجى الحضور قبل الموعد بعشر دقائق. — عيادة NABD`;
  }
  if ((match = text.match(/^Hello (.+?), your appointment with Dr\. (.+?) is confirmed\. [—-] NABD Clinic$/))) {
    return `مرحبًا ${isolate(match[1])}، تم تأكيد موعدك مع د. ${isolate(match[2])}. — عيادة NABD`;
  }
  if ((match = text.match(/^Hello (.+?), your appointment with Dr\. (.+?) has been rescheduled to (.+?)\. [—-] NABD Clinic$/))) {
    return `مرحبًا ${isolate(match[1])}، أُعيدت جدولة موعدك مع د. ${isolate(match[2])} إلى ${localizeEnglishDateTime(match[3], lang)}. — عيادة NABD`;
  }
  if ((match = text.match(/^Hello (.+?), your appointment with Dr\. (.+?) on (.+?) has been cancelled\. Please contact the clinic to book another time\. [—-] NABD Clinic$/))) {
    return `مرحبًا ${isolate(match[1])}، تم إلغاء موعدك مع د. ${isolate(match[2])} ${localizeEnglishDateTime(match[3], lang)}. يرجى التواصل مع العيادة لحجز وقت آخر. — عيادة NABD`;
  }
  if ((match = text.match(/^Hello (.+?), thank you for visiting NABD Clinic\. Your visit with Dr\. (.+?) on (.+?) is complete\. [—-] NABD Clinic$/))) {
    return `مرحبًا ${isolate(match[1])}، شكرًا لزيارتك عيادة NABD. اكتملت زيارتك مع د. ${isolate(match[2])} ${localizeEnglishDateTime(match[3], lang)}. — عيادة NABD`;
  }
  if ((match = text.match(/^Reminder: Hello (.+?), your appointment with Dr\. (.+?) is on (.+?)\. Please contact the clinic if you need to reschedule\. [—-] NABD Clinic$/))) {
    return `تذكير: مرحبًا ${isolate(match[1])}، موعدك مع د. ${isolate(match[2])} ${localizeEnglishDateTime(match[3], lang)}. يرجى التواصل مع العيادة إذا كنت بحاجة إلى إعادة الجدولة. — عيادة NABD`;
  }
  if ((match = text.match(/^Hello (.+?), there is an update to your NABD Clinic appointment\.$/))) {
    return `مرحبًا ${isolate(match[1])}، هناك تحديث على موعدك في عيادة NABD.`;
  }
  if ((match = text.match(/^Hello (.+?),\nYour NABD Clinic patient account has been created successfully\.\nYou can now sign in to book appointments, view your medical records and manage your bills\.\n[—-] NABD Clinic$/))) {
    return `مرحبًا ${isolate(match[1])}،\nتم إنشاء حساب المريض الخاص بك في عيادة NABD بنجاح.\nيمكنك الآن تسجيل الدخول لحجز المواعيد وعرض سجلاتك الطبية وإدارة فواتيرك.\n— عيادة NABD`;
  }
  if ((match = text.match(/^The requested appointment with (.+?) on (.+?) is no longer available\.(.*)$/))) {
    const tail = String(match[3] || '')
      .replace(/^ Available alternatives: /, ' البدائل المتاحة: ')
      .replace(/^ Please choose another time\.$/, ' يرجى اختيار وقت آخر.');
    return `الموعد المطلوب مع ${isolate(match[1])} ${localizeEnglishDateTime(match[2], lang)} لم يعد متاحًا.${tail}`;
  }

  /* Audit descriptions. */
  if ((match = text.match(/^(.+) signed in$/))) {
    return `سجّل ${isolate(match[1])} الدخول.`;
  }
  if ((match = text.match(/^(.+) signed out$/))) {
    return `سجّل ${isolate(match[1])} الخروج.`;
  }
  if ((match = text.match(/^Password reset requested; email status: (.+)\.$/))) {
    return `طُلب إعادة تعيين كلمة المرور؛ حالة البريد الإلكتروني: ${emailStatusArabic(match[1])}.`;
  }
  if ((match = text.match(/^Reception registered patient (.+)$/))) {
    return `سجّل الاستقبال المريض ${isolate(match[1])}.`;
  }
  if ((match = text.match(/^Registered patient (.+)$/))) {
    return `تم تسجيل المريض ${isolate(match[1])}.`;
  }
  if ((match = text.match(/^Updated patient (.+)$/))) {
    return `تم تحديث بيانات المريض ${isolate(match[1])}.`;
  }
  if ((match = text.match(/^Restored patient (.+)$/))) {
    return `تمت استعادة المريض ${isolate(match[1])}.`;
  }
  if ((match = text.match(/^Archived patient (.+)$/))) {
    return `تمت أرشفة المريض ${isolate(match[1])}.`;
  }
  if ((match = text.match(/^Added (.+) policy for (.+)$/))) {
    return `تمت إضافة وثيقة ${isolate(match[1])} للمريض ${isolate(match[2])}.`;
  }
  if ((match = text.match(/^Updated insurance policy for (.+)$/))) {
    return `تم تحديث وثيقة التأمين للمريض ${isolate(match[1])}.`;
  }
  if ((match = text.match(/^Deactivated insurance policy for (.+)$/))) {
    return `تم تعطيل وثيقة التأمين للمريض ${isolate(match[1])}.`;
  }
  if ((match = text.match(/^Appointment booked for (.+)$/))) {
    return `تم حجز موعد لـ ${isolate(match[1])}.`;
  }
  if ((match = text.match(/^Booked (.+?) with (.+?) on (.+?) at (.+)$/))) {
    const when = localizeEnglishDateTime(`${match[3]} at ${match[4]}`, lang);
    return `تم حجز موعد لـ ${isolate(match[1])} مع ${isolate(match[2])} ${when}.`;
  }
  if ((match = text.match(/^Rescheduled to (.+?) at (.+)$/))) {
    return `أُعيدت جدولة الموعد إلى ${localizeEnglishDateTime(`${match[1]} at ${match[2]}`, lang)}.`;
  }
  if ((match = text.match(/^Doctor rescheduled to (.+?) at (.+)$/))) {
    return `أعاد الطبيب جدولة الموعد إلى ${localizeEnglishDateTime(`${match[1]} at ${match[2]}`, lang)}.`;
  }
  if ((match = text.match(/^Cancelled appointment for (.+)$/))) {
    return `تم إلغاء موعد ${isolate(match[1])}.`;
  }
  if ((match = text.match(/^Completed appointment for (.+)$/))) {
    return `تم إكمال موعد ${isolate(match[1])}.`;
  }
  if ((match = text.match(/^Completed visit for (.+)$/))) {
    return `تم إكمال زيارة ${isolate(match[1])}.`;
  }
  if ((match = text.match(/^Manual reminder for (.+)$/))) {
    return `تذكير يدوي لـ ${isolate(match[1])}.`;
  }
  if ((match = text.match(/^Patient self-booked with (.+)$/))) {
    return `حجز المريض موعدًا بنفسه مع ${isolate(match[1])}.`;
  }
  if ((match = text.match(/^Created record for (.+)$/))) {
    return `تم إنشاء سجل طبي لـ ${isolate(match[1])}.`;
  }
  if ((match = text.match(/^Medical record created for (.+)$/))) {
    return `تم إنشاء سجل طبي لـ ${isolate(match[1])}.`;
  }
  if ((match = text.match(/^Requested approval for record change \(request #(\d+)\)$/))) {
    return `طُلب اعتماد تعديل سجل (الطلب #${match[1]}).`;
  }
  if ((match = text.match(/^Added prescription (.+)$/))) {
    return `أُضيفت وصفة ${isolate(match[1])}.`;
  }
  if ((match = text.match(/^Approved record change request #(\d+) for (.+)$/))) {
    return `تم اعتماد طلب تعديل السجل #${match[1]} للمريض ${isolate(match[2])}.`;
  }
  if ((match = text.match(/^Rejected record change request #(\d+)$/))) {
    return `تم رفض طلب تعديل السجل #${match[1]}.`;
  }
  if ((match = text.match(/^(Cash|Card|Insurance) payment of (?:EGP )?([\d.,]+)(?: EGP)? received(?: for (.+))?$/))) {
    const suffix = match[3] ? ` عن الفاتورة ${isolate(match[3])}` : '';
    return `تم استلام دفعة ${paymentMethodArabic(match[1])} بقيمة ${formatMoney(Number(String(match[2]).replace(/,/g, '')), lang)}${suffix}.`;
  }
  if ((match = text.match(/^Generated (.+) for (.+) \(([\d.]+) EGP payable\)$/))) {
    return `تم إنشاء ${isolate(match[1])} لـ ${isolate(match[2])} (${formatMoney(Number(match[3]), lang)} مستحقة).`;
  }
  if ((match = text.match(/^Invoice (.+) generated for a completed visit$/))) {
    return `تم إنشاء الفاتورة ${isolate(match[1])} لزيارة مكتملة.`;
  }
  if ((match = text.match(/^Adjusted (.+); payable ([\d.]+) EGP$/))) {
    return `تم تعديل ${isolate(match[1])}؛ المبلغ المستحق ${formatMoney(Number(match[2]), lang)}.`;
  }
  if ((match = text.match(/^Branch (.+) \((.+)\) created\.$/))) {
    return `تم إنشاء الفرع ${isolate(match[1])} (${isolate(match[2])}).`;
  }
  if ((match = text.match(/^Branch (.+) updated\.$/))) {
    return `تم تحديث الفرع ${isolate(match[1])}.`;
  }
  if ((match = text.match(/^Created (.+) account for (.+)\.?$/))) {
    return `تم إنشاء حساب ${phraseFragment(match[1])} لـ ${isolate(match[2])}.`;
  }
  if ((match = text.match(/^Updated account for (.+)\.?$/))) {
    return `تم تحديث حساب ${isolate(match[1])}.`;
  }
  if ((match = text.match(/^Activated account for (.+)\.?$/))) {
    return `تم تفعيل حساب ${isolate(match[1])}.`;
  }
  if ((match = text.match(/^Deactivated account for (.+)\.?$/))) {
    return `تم تعطيل حساب ${isolate(match[1])}.`;
  }
  if ((match = text.match(/^Retried notification #(\d+)$/))) {
    return `تمت إعادة محاولة الإشعار #${match[1]}.`;
  }
  if ((match = text.match(/^Marked follow-up as resolved for notification #(\d+)$/))) {
    return `تم تعليم متابعة الإشعار #${match[1]} كمحلولة.`;
  }
  if ((match = text.match(/^Manual backup created \((.+)\)\.$/))) {
    return `تم إنشاء نسخة احتياطية يدوية (${isolate(match[1])}).`;
  }
  if ((match = text.match(/^Backup downloaded: (.+)\.$/))) {
    return `تم تنزيل النسخة الاحتياطية: ${isolate(match[1])}.`;
  }
  if ((match = text.match(/^Database restored from (.+); safety backup #(\d+)\.$/))) {
    return `تمت استعادة قاعدة البيانات من ${isolate(match[1])}؛ نسخة الأمان #${match[2]}.`;
  }
  if ((match = text.match(/^Patient account created via public registration \((.+)\)\.$/))) {
    const status = String(match[1]).includes('not sent')
      ? 'لم يُرسل بريد التأكيد — المزوّد غير مهيأ'
      : 'تم إرسال بريد التأكيد';
    return `تم إنشاء حساب المريض عبر التسجيل العام (${status}).`;
  }
  return null;
}

function phraseTranslator(lang) {
  return (value, vars = undefined) => {
    if (value === null || value === undefined) return '';
    const source = String(value);
    if (lang === 'en') return interpolate(source, vars);
    // Some controllers pass a flash message that was already localized before
    // render. Never translate Arabic copy a second time or warn about it.
    if (/[\u0600-\u06FF]/.test(source)) return interpolate(source, vars);
    const key = normalisePhrase(source);
    if (!key) return source;
    const translated = phraseLookup.ar.get(key);
    if (translated !== undefined) return interpolate(translated, vars);
    const pattern = translateBackendPattern(source, lang);
    if (pattern !== null) return pattern;
    if (process.env.NODE_ENV !== 'production') {
      const miss = `ar:${key}`;
      if (!missingPhrases.has(miss)) {
        missingPhrases.add(miss);
        console.warn(`[i18n] Missing Arabic phrase: ${key}`);
      }
    }
    return interpolate(source, vars);
  };
}

function parseDate(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const text = String(value);
  const date = text.length === 10 ? new Date(`${text}T00:00:00`) : new Date(text);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatNumber(value, lang) {
  const number = Number(value);
  if (!Number.isFinite(number)) return value === null || value === undefined ? '' : String(value);
  return new Intl.NumberFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB').format(number);
}

function formatDate(value, lang, options = {}) {
  if (lang === 'en') return helpers.formatDate(value);
  const date = parseDate(value);
  if (!date) return '\u2014';
  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    day: '2-digit', month: 'long', year: 'numeric', ...options
  }).format(date);
}

function formatDateLong(value, lang) {
  if (lang === 'en') return helpers.formatDateLong(value);
  const date = parseDate(value);
  if (!date) return '\u2014';
  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    weekday: 'long', day: '2-digit', month: 'long', year: 'numeric'
  }).format(date);
}

function formatDateTime(value, lang) {
  if (lang === 'en') return helpers.formatDateTime(value);
  const date = parseDate(value);
  if (!date) return '\u2014';
  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
  }).format(date);
}

function formatTime(value, lang) {
  if (lang === 'en') return helpers.formatTime(value);
  if (!value) return '\u2014';
  const [hourString, minuteString] = String(value).slice(0, 5).split(':');
  const hour = Number(hourString);
  const minute = Number(minuteString);
  if (Number.isNaN(hour) || Number.isNaN(minute)) return value;
  const date = new Date(2000, 0, 1, hour, minute);
  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    hour: 'numeric', minute: '2-digit'
  }).format(date);
}

function formatMoney(value, lang) {
  if (lang === 'en') return helpers.formatMoney(value);
  const amount = Number(value || 0);
  return new Intl.NumberFormat('ar-EG-u-nu-latn', {
    style: 'currency', currency: CURRENCY, currencyDisplay: 'code',
    minimumFractionDigits: 2, maximumFractionDigits: 2
  }).format(amount);
}

function fullMonthLabel(value, lang) {
  if (lang === 'en') return helpers.fullMonthLabel(value);
  if (!value) return '';
  const [year, month] = String(value).split('-');
  const date = new Date(Number(year), Number(month) - 1, 1);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', { month: 'short', year: 'numeric' }).format(date);
}

function dayName(value, lang) {
  if (lang === 'en') return helpers.dayName(value);
  const english = helpers.dayName(value);
  return DAY_NAMES_AR[english] || english;
}

function translateValue(value, tt) {
  if (typeof value === 'string') return tt(value);
  if (Array.isArray(value)) return value.map((item) => translateValue(item, tt));
  if (value && typeof value === 'object') {
    if (typeof value.msg === 'string') return { ...value, msg: tt(value.msg) };
    if (typeof value.message === 'string') return { ...value, message: tt(value.message) };
  }
  return value;
}

function translateErrors(errors, tt) {
  if (!errors || typeof errors !== 'object') return errors;
  const result = {};
  for (const [key, value] of Object.entries(errors)) {
    result[key] = translateValue(value, tt);
  }
  return result;
}

function readCookie(req, name) {
  const header = req.headers && req.headers.cookie;
  if (!header) return '';
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    if (part.slice(0, index).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(index + 1).trim());
    } catch (error) {
      return part.slice(index + 1).trim();
    }
  }
  return '';
}

const LANGUAGE_COOKIE = 'nabd.lang';
const LANGUAGE_COOKIE_AGE = 365 * 24 * 60 * 60 * 1000;

function i18n(req, res, next) {
  const requested = normalise(req.query && req.query.lang);
  const cookieLang = normalise(readCookie(req, LANGUAGE_COOKIE));
  const lang = requested
    || normalise(req.session && req.session.lang)
    || cookieLang
    || normalise(req.user && req.user.language)
    || 'en';

  // Mirror the active language into a long-lived cookie so the choice survives
  // logout and a new session, not just the current authenticated session.
  if (cookieLang !== lang) {
    res.cookie(LANGUAGE_COOKIE, lang, {
      maxAge: LANGUAGE_COOKIE_AGE,
      sameSite: 'lax',
      httpOnly: false,
      path: '/'
    });
  }

  if (requested) {
    if (req.session) req.session.lang = requested;
    if (req.user) {
      try {
        const User = require('../models/User');
        User.setLanguage(req.user.user_id, requested);
      } catch (error) {
        // Preference persistence is best-effort; the session value still applies.
      }
    }
  } else if (req.session && !req.session.lang) {
    req.session.lang = lang;
  }

  const t = translator(lang);
  const tt = phraseTranslator(lang);
  req.t = t;
  req.tt = tt;
  req.lang = lang;

  res.locals.lang = lang;
  res.locals.locale = lang === 'ar' ? 'ar-EG' : 'en-GB';
  res.locals.dir = lang === 'ar' ? 'rtl' : 'ltr';
  res.locals.htmlLocale = lang === 'ar' ? 'ar-EG' : 'en-GB';
  res.locals.dateLocale = lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB';
  res.locals.t = t;
  res.locals.tt = tt;
  // Page titles are sometimes user data (for example a patient's name) and
  // sometimes static copy. Translate only catalogued copy and leave raw names
  // untouched, without emitting a missing-phrase warning for them.
  res.locals.pageTitleText = (value) => {
    if (value === null || value === undefined) return '';
    const key = normalisePhrase(value);
    const table = phraseLookup[lang];
    return table && table.has(key) ? tt(value) : String(value);
  };
  res.locals.otherLang = lang === 'ar' ? 'en' : 'ar';
  res.locals.languageSwitchLabel = t('language.switch');
  res.locals.isRtl = lang === 'ar';

  // Locale-aware presentation helpers. English keeps the original formatting
  // exactly; Arabic formats the same stored values with Arabic month names.
  res.locals.formatDate = (value, options) => formatDate(value, lang, options);
  res.locals.formatDateLong = (value) => formatDateLong(value, lang);
  res.locals.formatDateTime = (value) => formatDateTime(value, lang);
  res.locals.formatTime = (value) => formatTime(value, lang);
  res.locals.formatMoney = (value) => formatMoney(value, lang);
  res.locals.fullMonthLabel = (value) => fullMonthLabel(value, lang);
  res.locals.dayName = (value) => dayName(value, lang);
  res.locals.formatDateLocale = (value, options) => formatDate(value, lang, options);
  res.locals.formatDateTimeLocale = (value) => formatDateTime(value, lang);
  res.locals.formatNumberLocale = (value) => formatNumber(value, lang);
  res.locals.formatCurrencyLocale = (value, currency) => formatMoney(value, lang, currency);

  res.locals.roleLabels = {
    patient: t('role.patient'),
    doctor: t('role.doctor'),
    receptionist: t('role.receptionist'),
    billing: t('role.billing'),
    admin: t('role.admin')
  };

  const buildLabelMap = (entries) => {
    const result = {};
    for (const [value, key] of Object.entries(entries)) result[value] = t(key);
    return result;
  };

  res.locals.statusLabels = buildLabelMap({
    Scheduled: 'status.scheduled',
    scheduled: 'status.scheduled',
    Rescheduled: 'status.rescheduled',
    rescheduled: 'status.rescheduled',
    Cancelled: 'status.cancelled',
    cancelled: 'status.cancelled',
    Canceled: 'status.cancelled',
    Completed: 'status.completed',
    completed: 'status.completed',
    Pending: 'status.pending',
    pending: 'status.pending',
    'Partially Paid': 'status.partiallyPaid',
    'Partially paid': 'status.partiallyPaid',
    partially_paid: 'status.partiallyPaid',
    Paid: 'status.paid',
    paid: 'status.paid',
    Refunded: 'status.refunded',
    refunded: 'status.refunded',
    Draft: 'status.draft',
    draft: 'status.draft',
    Submitted: 'status.submitted',
    submitted: 'status.submitted',
    Approved: 'status.approved',
    approved: 'status.approved',
    Rejected: 'status.rejected',
    rejected: 'status.rejected',
    Archived: 'status.archived',
    archived: 'status.archived',
    Active: 'status.active',
    active: 'status.active',
    Inactive: 'status.inactive',
    inactive: 'status.inactive',
    Sent: 'status.sent',
    sent: 'status.sent',
    Failed: 'status.failed',
    failed: 'status.failed',
    Retrying: 'status.retrying',
    retrying: 'status.retrying',
    OK: 'status.ok',
    ok: 'status.ok',
    Unknown: 'status.unknown',
    unknown: 'status.unknown',
    Required: 'status.required',
    required: 'status.required',
    'Not needed': 'status.notNeeded',
    not_needed: 'status.notNeeded',
    'Not required': 'status.notNeeded',
    Working: 'status.working',
    working: 'status.working',
    Off: 'status.off',
    off: 'status.off',
    Open: 'status.open',
    open: 'status.open',
    Closed: 'status.closed',
    closed: 'status.closed',
    'Accepting patients': 'status.acceptingPatients',
    accepting_patients: 'status.acceptingPatients',
    Paused: 'status.paused',
    paused: 'status.paused',
    manual: 'status.required',
    automatic: 'status.working'
  });

  res.locals.methodLabels = buildLabelMap({
    Cash: 'method.cash',
    cash: 'method.cash',
    Card: 'method.card',
    card: 'method.card',
    Insurance: 'method.insurance',
    insurance: 'method.insurance'
  });
  res.locals.genderLabels = buildLabelMap({
    Male: 'gender.male',
    male: 'gender.male',
    Female: 'gender.female',
    female: 'gender.female',
    Other: 'gender.other',
    other: 'gender.other'
  });
  res.locals.channelLabels = buildLabelMap({
    sms: 'channel.sms',
    SMS: 'channel.sms',
    email: 'channel.email',
    Email: 'channel.email',
    EMAIL: 'channel.email'
  });

  res.locals.auditActionLabels = buildLabelMap({
    LOGIN: 'audit.login',
    LOGOUT: 'audit.logout',
    PASSWORD_RESET_REQUESTED: 'audit.passwordResetRequested',
    PASSWORD_RESET: 'audit.passwordReset',
    PROFILE_UPDATED: 'audit.profileUpdated',
    PASSWORD_CHANGED: 'audit.passwordChanged',
    PATIENT_REGISTRATION: 'audit.patientRegistration',
    PATIENT_REGISTERED: 'audit.patientRegistered',
    PATIENT_UPDATED: 'audit.patientUpdated',
    INSURANCE_ADDED: 'audit.insuranceAdded',
    INSURANCE_UPDATED: 'audit.insuranceUpdated',
    INSURANCE_DEACTIVATED: 'audit.insuranceDeactivated',
    APPOINTMENT_BOOKED: 'audit.appointmentBooked',
    APPOINTMENT_RESCHEDULED: 'audit.appointmentRescheduled',
    APPOINTMENT_CANCELLED: 'audit.appointmentCancelled',
    APPOINTMENT_COMPLETED: 'audit.appointmentCompleted',
    REMINDER_SENT: 'audit.reminderSent',
    RECORD_CREATED: 'audit.recordCreated',
    RECORD_CHANGE_REQUESTED: 'audit.recordChangeRequested',
    RECORD_UPDATED: 'audit.recordUpdated',
    RECORD_ARCHIVED: 'audit.recordArchived',
    RECORD_RESTORED: 'audit.recordRestored',
    PRESCRIPTION_ADDED: 'audit.prescriptionAdded',
    RECORD_CHANGE_APPROVED: 'audit.recordChangeApproved',
    RECORD_CHANGE_REJECTED: 'audit.recordChangeRejected',
    NOTIFICATION_RETRIED: 'audit.notificationRetried',
    NOTIFICATION_FOLLOWUP_RESOLVED: 'audit.notificationFollowUpResolved',
    SCHEDULE_UPDATED: 'audit.scheduleUpdated',
    BACKUP_CREATED: 'audit.backupCreated',
    BACKUP_DOWNLOADED: 'audit.backupDownloaded',
    BACKUP_RESTORED: 'audit.backupRestored',
    USER_CREATED: 'audit.userCreated',
    USER_UPDATED: 'audit.userUpdated',
    USER_ACTIVATED: 'audit.userActivated',
    USER_DEACTIVATED: 'audit.userDeactivated',
    INVOICE_GENERATED: 'audit.invoiceGenerated',
    INVOICE_ADJUSTED: 'audit.invoiceAdjusted',
    PAYMENT_RECEIVED: 'audit.paymentReceived',
    INSURANCE_CLAIM_UPDATED: 'audit.insuranceClaimUpdated',
    BRANCH_CREATED: 'audit.branchCreated',
    BRANCH_UPDATED: 'audit.branchUpdated'
  });
  res.locals.auditActionLabel = (value) => {
    if (!value) return '';
    return res.locals.auditActionLabels[value] || tt(value);
  };
  res.locals.entityTypeLabels = buildLabelMap({
    Appointment: 'entity.appointment',
    Backup: 'entity.backup',
    Branch: 'entity.branch',
    Doctor: 'entity.doctor',
    Insurance: 'entity.insurance',
    InsuranceClaim: 'entity.insuranceClaim',
    Invoice: 'entity.invoice',
    MedicalRecord: 'entity.medicalRecord',
    Notification: 'entity.notification',
    Patient: 'entity.patient',
    User: 'entity.user'
  });
  res.locals.entityTypeLabel = (value) => {
    if (!value) return '';
    return res.locals.entityTypeLabels[value] || value;
  };

  res.locals.statusLabel = (value) => {
    if (value === null || value === undefined || value === '') return '';
    return res.locals.statusLabels[value] || tt(value);
  };
  res.locals.methodLabel = (value) => (value ? (res.locals.methodLabels[value] || value) : '');
  res.locals.genderLabel = (value) => (value ? (res.locals.genderLabels[value] || value) : '');
  res.locals.channelLabel = (value) => {
    if (!value) return '';
    return res.locals.channelLabels[value] || res.locals.channelLabels[String(value).toLowerCase()] || value;
  };
  res.locals.roleLabel = (value) => (value ? (res.locals.roleLabels[value] || value) : '');
  res.locals.plural = (count, singular, pluralValue) => (Number(count) === 1 ? singular : (pluralValue || singular));
  // Isolate user-controlled values inside mixed-direction sentences without
  // changing the stored data. English output is unchanged.
  res.locals.bidi = (value) => {
    if (value === null || value === undefined) return '';
    return lang === 'ar' ? `\u2068${String(value)}\u2069` : String(value);
  };
  // Appointment reasons combine free-form user text with a system-generated
  // cancellation suffix. Translate only that fixed suffix; never touch data.
  res.locals.reasonText = (value) => {
    if (value === null || value === undefined || value === '') return '';
    const source = String(value);
    if (lang !== 'ar') return source;
    return source
      .replace(/(^|\| )Cancellation: Cancelled by patient$/, '$1الإلغاء: ألغى المريض الموعد')
      .replace(/(^|\| )Cancellation: /, '$1الإلغاء: ');
  };

  res.locals.clientI18n = {
    lang,
    dir: lang === 'ar' ? 'rtl' : 'ltr',
    locale: lang === 'ar' ? 'ar-EG' : 'en-GB',
    numberLocale: lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB',
    currency: CURRENCY,
    hidePassword: t('client.hidePassword'),
    showPassword: t('client.showPassword'),
    pleaseConfirm: t('client.pleaseConfirm'),
    confirmText: t('client.confirmText'),
    keepEditing: t('client.keepEditing'),
    yesContinue: t('client.yesContinue'),
    working: t('client.working'),
    checkingAvailability: t('client.checkingAvailability'),
    chooseDoctorDate: t('client.chooseDoctorDate'),
    doctorNotWorking: t('client.doctorNotWorking'),
    noTimes: t('client.noTimes'),
    availabilityError: t('client.availabilityError'),
    nearestSlots: t('client.nearestSlots'),
    workingHours: t('client.workingHours'),
    slot: t('client.slot'),
    slots: t('client.slots'),
    subtotal: t('client.subtotal'),
    tax: t('client.tax'),
    total: t('client.total'),
    discount: t('client.discount'),
    insurance: t('client.insurance'),
    patientPayable: t('client.patientPayable')
  };

  // Flash messages are stored in English by controllers, so translate them at
  // render time. `tt` only matches known UI copy, never free-form user data.
  for (const key of ['successMessages', 'errorMessages', 'infoMessages']) {
    if (Array.isArray(res.locals[key])) {
      res.locals[key] = res.locals[key].map((message) => tt(message));
    }
  }

  // Translate the small set of per-render UI locals that are not wrapped in
  // the view: page titles, validation errors and friendly error messages.
  const originalRender = res.render.bind(res);
  res.render = function renderLocalized(view, options, callback) {
    let locals = options;
    let done = callback;
    if (typeof locals === 'function') {
      done = locals;
      locals = {};
    }
    if (locals && typeof locals === 'object') {
      if (locals.errors) locals.errors = translateErrors(locals.errors, tt);
      if (typeof locals.message === 'string') locals.message = tt(locals.message);
      if (typeof locals.formError === 'string') locals.formError = tt(locals.formError);
    }
    return originalRender(view, locals, done);
  };

  return next();
}

function setLanguage(req, res) {
  const lang = normalise(req.params.lang) || 'en';
  res.cookie(LANGUAGE_COOKIE, lang, {
    maxAge: LANGUAGE_COOKIE_AGE,
    sameSite: 'lax',
    httpOnly: false,
    path: '/'
  });
  if (req.session) req.session.lang = lang;
  if (req.user) {
    try {
      const User = require('../models/User');
      User.setLanguage(req.user.user_id, lang);
    } catch (error) {
      // Ignore persistence failures; the redirect still applies the session value.
    }
  }
  const target = req.get('referer');
  if (target && target.startsWith('/') && !target.startsWith('//') && !target.startsWith('/language/')) {
    return res.redirect(target);
  }
  return res.redirect(req.user ? '/dashboard' : '/');
}

module.exports = {
  i18n,
  setLanguage,
  SUPPORTED,
  translator,
  phraseTranslator,
  normalisePhrase,
  missingKeys,
  missingPhrases,
  formatDate,
  formatNumber,
  formatCurrency: formatMoney,
  formatDateTime
};
