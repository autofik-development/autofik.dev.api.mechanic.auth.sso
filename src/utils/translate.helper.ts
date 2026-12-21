import { Language } from '../enum';

// Exact-match English -> Khmer translations for every static `message` string
// passed to ApiResponse across the API. Keyed by the literal English text
// (not by response `code`) because the same code (e.g. VALIDATION_ERROR) is
// reused with many different messages, while some messages (e.g. the
// ErrorCodeUtiles.INVALID_TOKEN text) are shared verbatim across many codes.
const KM_TRANSLATIONS: Record<string, string> = {
  // Generic / health
  'Operation completed successfully': 'ប្រតិបត្តិការបានបញ្ចប់ដោយជោគជ័យ',
  'Internal server error': 'មានបញ្ហាខាងក្នុងម៉ាស៊ីនមេ',
  ok: 'ប្រព័ន្ធដំណើរការធម្មតា',
  'Service degraded': 'សេវាកម្មដំណើរការមិនប្រក្រតី',

  // Auth / token errors (ErrorCodeUtiles, also reached via AuthError.message)
  'Invalid username or password': 'ឈ្មោះអ្នកប្រើប្រាស់ ឬលេខសម្ងាត់មិនត្រឹមត្រូវ',
  'User not found': 'រកមិនឃើញអ្នកប្រើប្រាស់',
  'User already exists': 'អ្នកប្រើប្រាស់នេះមានរួចហើយ',
  'Invalid or expired token': 'Token មិនត្រឹមត្រូវ ឬបានផុតកំណត់ហើយ',
  'Token has expired': 'Token បានផុតកំណត់ហើយ',
  'Failed to connect to Authentik server': 'មិនអាចភ្ជាប់ទៅម៉ាស៊ីនមេ Authentik បានទេ',
  'Vehicle not found': 'រកមិនឃើញយានយន្ត',
  'Access denied': 'ការចូលប្រើត្រូវបានបដិសេធ',
  'Failed to send SMS verification code': 'មិនអាចផ្ញើលេខកូដផ្ទៀងផ្ទាត់តាម SMS បានទេ',
  'Invalid service code': 'កូដសេវាកម្មមិនត្រឹមត្រូវ',

  // Auth errors thrown from the service layer (surface as err.message via AuthError)
  'A valid phone number in E.164 format (e.g. +628123456789) is required':
    'តម្រូវឱ្យមានលេខទូរស័ព្ទត្រឹមត្រូវតាមទម្រង់ E.164 (ឧទាហរណ៍ +628123456789)',
  'Either phone or requestId is required': 'តម្រូវឱ្យមានលេខទូរស័ព្ទ ឬ requestId',
  'Session not found or expired': 'រកមិនឃើញសម័យប្រើប្រាស់ ឬបានផុតកំណត់ហើយ',
  'Failed to refresh with identity provider': 'មិនអាចធ្វើឱ្យស្រស់ជាមួយអ្នកផ្តល់អត្តសញ្ញាណបានទេ',
  'OAuth session cookie missing': 'បាត់ cookie សម័យ OAuth',
  'OAuth state mismatch': 'OAuth state មិនត្រូវគ្នា',
  'This account has been suspended': 'គណនីនេះត្រូវបានផ្អាក',
  'Failed to set up user in identity provider': 'មិនអាចរៀបចំអ្នកប្រើប្រាស់នៅក្នុងអ្នកផ្តល់អត្តសញ្ញាណបានទេ',
  'Failed to set up mechanic in identity provider': 'មិនអាចរៀបចំជាងនៅក្នុងអ្នកផ្តល់អត្តសញ្ញាណបានទេ',
  'OAuth code exchange failed': 'ការផ្លាស់ប្តូរកូដ OAuth បានបរាជ័យ',
  'Failed to obtain tokens from identity provider': 'មិនអាចទទួលបាន Token ពីអ្នកផ្តល់អត្តសញ្ញាណបានទេ',

  // OTP verification failures (MechanicOtpService)
  'Invalid OTP': 'កូដ OTP មិនត្រឹមត្រូវ',
  'OTP request not found or expired': 'រកមិនឃើញការស្នើសុំ OTP ឬបានផុតកំណត់ហើយ',
  'Invalid verification code': 'កូដផ្ទៀងផ្ទាត់មិនត្រឹមត្រូវ',
  'Too many attempts, request a new code': 'ព្យាយាមច្រើនដងពេក សូមស្នើសុំកូដថ្មី',
  'OTP expired': 'កូដ OTP បានផុតកំណត់ហើយ',
  'Verification failed': 'ការផ្ទៀងផ្ទាត់បរាជ័យ',
  'Failed to verify code': 'មិនអាចផ្ទៀងផ្ទាត់កូដបានទេ',
  'Failed to send verification code': 'មិនអាចផ្ញើកូដផ្ទៀងផ្ទាត់បានទេ',

  // Misc auth
  'Missing bearer token': 'បាត់ Bearer token',
  'user not complete profile': 'អ្នកប្រើប្រាស់មិនទាន់បំពេញព័ត៌មានប្រវត្តិរូបពេញលេញទេ',
  'mechanic not complete profile': 'ជាងមិនទាន់បំពេញព័ត៌មានប្រវត្តិរូបពេញលេញទេ',
  Unauthorized: 'គ្មានសិទ្ធិចូលប្រើ',
  'Verify token not found': 'រកមិនឃើញ Verify token',
  'Mechanic not found': 'រកមិនឃើញជាង',
  'Verify documents not found for this mechanic': 'រកមិនឃើញឯកសារផ្ទៀងផ្ទាត់សម្រាប់ជាងនេះ',
  "status must be 'approved' or 'rejected'": "status ត្រូវតែជា 'approved' ឬ 'rejected'",
  'mechanicId is required': 'តម្រូវឱ្យមាន mechanicId',
  'Verify document status updated successfully': 'ស្ថានភាពឯកសារផ្ទៀងផ្ទាត់ត្រូវបានកែប្រែដោយជោគជ័យ',
  'Valid customerId and mechanicId are required': 'តម្រូវឱ្យមាន customerId និង mechanicId ត្រឹមត្រូវ',
  'score must be an integer from 1 to 5': 'score ត្រូវតែជាចំនួនគត់ពី 1 ដល់ 5',
  'comment must be a string': 'comment ត្រូវតែជាអក្សរ',
  'This customer has already rated this mechanic': 'អតិថិជននេះបានវាយតម្លៃជាងនេះរួចហើយ',

  // Validation
  'code is required (phone or requestId)': 'តម្រូវឱ្យមានកូដ (លេខទូរស័ព្ទ ឬ requestId)',
  'phone is required': 'តម្រូវឱ្យមានលេខទូរស័ព្ទ',
  'service-code header is required': 'តម្រូវឱ្យមាន header service-code',
  'Missing code or state': 'បាត់ code ឬ state',
  'image file is required': 'តម្រូវឱ្យមានឯកសាររូបភាព',
  'A valid latitude (-90 to 90) and longitude (-180 to 180) are required':
    'តម្រូវឱ្យមាន latitude (-90 ដល់ 90) និង longitude (-180 ដល់ 180) ត្រឹមត្រូវ',
  'At least one file is required': 'តម្រូវឱ្យមានឯកសារយ៉ាងតិចមួយ',
  'No valid files provided. Allowed fields: selfie, work-video, national-id':
    'មិនមានឯកសារត្រឹមត្រូវត្រូវបានផ្ដល់ជូនទេ។ ប្រភេទដែលអនុញ្ញាត៖ selfie, work-video, national-id',
  'Missing id parameter': 'បាត់ប៉ារ៉ាម៉ែត្រ id',
  'Missing To or Body': 'បាត់ To ឬ Body',
  'Webhook token not configured': 'Webhook token មិនទាន់បានកំណត់រចនាសម្ព័ន្ធ',
  'SMS gateway credentials not configured': 'ព័ត៌មានសម្គាល់ SMS gateway មិនទាន់បានកំណត់រចនាសម្ព័ន្ធ',
  'SMS send failed': 'ការផ្ញើ SMS បរាជ័យ',

  // Account deletion
  'reason is required': 'តម្រូវឱ្យមានមូលហេតុ (reason)',
  'reason must be at most 500 characters': 'មូលហេតុ (reason) មិនត្រូវលើសពី 500 តួអក្សរទេ',
  'Account age retrieved successfully': 'ទាញយកអាយុគណនីដោយជោគជ័យ',
  'Account deleted successfully': 'គណនីត្រូវបានលុបដោយជោគជ័យ',

  // Success - user
  'OTP request sent successfully': 'ការស្នើសុំកូដ OTP ត្រូវបានផ្ញើដោយជោគជ័យ',
  'SMS OTP request sent successfully': 'ការស្នើសុំកូដ OTP តាម SMS ត្រូវបានផ្ញើដោយជោគជ័យ',
  'Telegram OTP verified successfully': 'កូដ OTP តាម Telegram ត្រូវបានផ្ទៀងផ្ទាត់ដោយជោគជ័យ',
  'SMS OTP verified successfully': 'កូដ OTP តាម SMS ត្រូវបានផ្ទៀងផ្ទាត់ដោយជោគជ័យ',
  'Telegram OTP resent successfully': 'កូដ OTP តាម Telegram ត្រូវបានផ្ញើឡើងវិញដោយជោគជ័យ',
  'SMS OTP resent successfully': 'កូដ OTP តាម SMS ត្រូវបានផ្ញើឡើងវិញដោយជោគជ័យ',
  'Session refreshed successfully': 'សម័យប្រើប្រាស់ត្រូវបានធ្វើឱ្យស្រស់ដោយជោគជ័យ',
  'Authorization URL generated': 'តំណភ្ជាប់សម្រាប់ការផ្ទៀងផ្ទាត់សិទ្ធិត្រូវបានបង្កើត',
  'OAuth login successful': 'ការចូលប្រើតាម OAuth ជោគជ័យ',
  'Logged out successfully': 'បានចាកចេញដោយជោគជ័យ',
  'Logged out from all devices successfully': 'បានចាកចេញពីឧបករណ៍ទាំងអស់ដោយជោគជ័យ',
  'Profile verified successfully': 'ប្រវត្តិរូបត្រូវបានផ្ទៀងផ្ទាត់ដោយជោគជ័យ',
  'Profile retrieved successfully': 'ទាញយកប្រវត្តិរូបដោយជោគជ័យ',
  'Profile updated successfully': 'ប្រវត្តិរូបត្រូវបានកែប្រែដោយជោគជ័យ',
  'Profile image updated successfully': 'រូបភាពប្រវត្តិរូបត្រូវបានកែប្រែដោយជោគជ័យ',
  'Vehicles retrieved successfully': 'ទាញយកបញ្ជីយានយន្តដោយជោគជ័យ',
  'Vehicle retrieved successfully': 'ទាញយកយានយន្តដោយជោគជ័យ',
  'Vehicle created successfully': 'យានយន្តត្រូវបានបង្កើតដោយជោគជ័យ',
  'Vehicle updated successfully': 'យានយន្តត្រូវបានកែប្រែដោយជោគជ័យ',
  'Verify tokens retrieved successfully': 'ទាញយកបញ្ជី Verify token ដោយជោគជ័យ',

  // Success - mechanic
  'Mechanic OTP request sent successfully': 'ការស្នើសុំកូដ OTP របស់ជាងត្រូវបានផ្ញើដោយជោគជ័យ',
  'Mechanic SMS OTP request sent successfully': 'ការស្នើសុំកូដ OTP តាម SMS របស់ជាងត្រូវបានផ្ញើដោយជោគជ័យ',
  'Mechanic Telegram OTP verified successfully': 'កូដ OTP តាម Telegram របស់ជាងត្រូវបានផ្ទៀងផ្ទាត់ដោយជោគជ័យ',
  'Mechanic SMS OTP verified successfully': 'កូដ OTP តាម SMS របស់ជាងត្រូវបានផ្ទៀងផ្ទាត់ដោយជោគជ័យ',
  'Mechanic Telegram OTP resent successfully': 'កូដ OTP តាម Telegram របស់ជាងត្រូវបានផ្ញើឡើងវិញដោយជោគជ័យ',
  'Mechanic SMS OTP resent successfully': 'កូដ OTP តាម SMS របស់ជាងត្រូវបានផ្ញើឡើងវិញដោយជោគជ័យ',
  'Mechanic session refreshed successfully': 'សម័យប្រើប្រាស់របស់ជាងត្រូវបានធ្វើឱ្យស្រស់ដោយជោគជ័យ',
  'Mechanic logged out successfully': 'ជាងបានចាកចេញដោយជោគជ័យ',
  'Mechanic logged out from all devices successfully': 'ជាងបានចាកចេញពីឧបករណ៍ទាំងអស់ដោយជោគជ័យ',
  'Location updated successfully': 'ទីតាំងត្រូវបានកែប្រែដោយជោគជ័យ',
  'Skill service updated successfully': 'សេវាកម្មជំនាញត្រូវបានកែប្រែដោយជោគជ័យ',
  'Verify documents updated successfully': 'ឯកសារផ្ទៀងផ្ទាត់ត្រូវបានកែប្រែដោយជោគជ័យ',
  'Online status updated successfully': 'ស្ថានភាពអនឡាញត្រូវបានកែប្រែដោយជោគជ័យ',
  'Rating submitted successfully': 'ការវាយតម្លៃត្រូវបានដាក់ស្នើដោយជោគជ័យ',
  "onlineStatus must be 'online' or 'offline'": "onlineStatus ត្រូវតែជា 'online' ឬ 'offline'",

  // Upload
  'Only one image file is allowed.': 'អនុញ្ញាតឲ្យប្រើប្រាស់ឯកសាររូបភាពតែមួយប៉ុណ្ណោះ។',
  'Only one video file is allowed.': 'អនុញ្ញាតឲ្យប្រើប្រាស់ឯកសារវីដេអូតែមួយប៉ុណ្ណោះ។',
  'Failed to upload profile image': 'ការផ្ទុកឡើងរូបភាពប្រវត្តិរូបបានបរាជ័យ',
  'Failed to upload all documents': 'ការផ្ទុកឡើងឯកសារទាំងអស់បានបរាជ័យ',
};

// A handful of messages embed a dynamic value (e.g. the configured file size
// limit) so they can't be matched by exact text. Matched only after the exact
// lookup above misses.
const KM_TEMPLATE_TRANSLATIONS: Array<{
  pattern: RegExp;
  build: (match: RegExpMatchArray) => string;
}> = [
  {
    pattern: /^Image too large\. Maximum size is ([\d.]+)MB\.$/,
    build: (m) => `រូបភាពមានទំហំធំពេក។ ទំហំអតិបរមាគឺ ${m[1]}MB។`,
  },
  {
    pattern: /^Video too large\. Maximum size is ([\d.]+)MB\.$/,
    build: (m) => `វីដេអូមានទំហំធំពេក។ ទំហំអតិបរមាគឺ ${m[1]}MB។`,
  },
  {
    pattern: /^Too many OTP requests\. Please wait (\d+) seconds before trying again\.$/,
    build: (m) => `សំណើ OTP ច្រើនពេក។ សូមរង់ចាំ ${m[1]} វិនាទី មុននឹងព្យាយាមម្តងទៀត។`,
  },
  {
    pattern:
      /^Account must be at least 30 days old to be deleted\. You can delete it on or after (.+)$/,
    build: (m) => `គណនីត្រូវមានអាយុយ៉ាងតិច 30 ថ្ងៃ ទើបអាចលុបបាន។ អ្នកអាចលុបវាបានចាប់ពី ${m[1]} តទៅ`,
  },
  {
    pattern: /^Cannot resolve phone from Authentik username: (.+)$/,
    build: (m) => `មិនអាចកំណត់លេខទូរស័ព្ទពីឈ្មោះអ្នកប្រើប្រាស់ Authentik: ${m[1]} បានទេ`,
  },
];

// Translates a response `message` for the given language. Messages with no
// matching entry (unknown text, or text carrying dynamic provider/error
// content that can't be reliably translated) are returned unchanged.
export function translateMessage(message: string, lang: Language): string {
  if (lang !== Language.KM) return message;

  const exact = KM_TRANSLATIONS[message];
  if (exact) return exact;

  for (const { pattern, build } of KM_TEMPLATE_TRANSLATIONS) {
    const match = message.match(pattern);
    if (match) return build(match);
  }

  return message;
}
