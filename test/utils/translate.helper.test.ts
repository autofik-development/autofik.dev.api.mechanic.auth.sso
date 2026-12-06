import { describe, expect, it } from 'vitest';
import { translateMessage } from '../../src/utils/translate.helper';
import { Language } from '../../src/enum';

describe('translateMessage', () => {
  it('returns the original message unchanged for English', () => {
    expect(translateMessage('User not found', Language.EN)).toBe('User not found');
  });

  it('translates a known message to Khmer', () => {
    expect(translateMessage('User not found', Language.KM)).toBe('រកមិនឃើញអ្នកប្រើប្រាស់');
  });

  it.each([
    [
      'Valid customerId and mechanicId are required',
      'តម្រូវឱ្យមាន customerId និង mechanicId ត្រឹមត្រូវ',
    ],
    ['score must be an integer from 1 to 5', 'score ត្រូវតែជាចំនួនគត់ពី 1 ដល់ 5'],
    ['comment must be a string', 'comment ត្រូវតែជាអក្សរ'],
    ['This customer has already rated this mechanic', 'អតិថិជននេះបានវាយតម្លៃជាងនេះរួចហើយ'],
    ['Rating submitted successfully', 'ការវាយតម្លៃត្រូវបានដាក់ស្នើដោយជោគជ័យ'],
  ])('translates rating message "%s" to Khmer and preserves English', (english, khmer) => {
    expect(translateMessage(english, Language.EN)).toBe(english);
    expect(translateMessage(english, Language.KM)).toBe(khmer);
  });

  it('falls back to the original message when no Khmer translation exists', () => {
    const dynamic = 'Something unexpected happened from a downstream provider';
    expect(translateMessage(dynamic, Language.KM)).toBe(dynamic);
  });

  it('translates templated upload-size messages by substituting the dynamic value', () => {
    expect(translateMessage('Image too large. Maximum size is 5.0MB.', Language.KM)).toBe(
      'រូបភាពមានទំហំធំពេក។ ទំហំអតិបរមាគឺ 5.0MB។',
    );
    expect(translateMessage('Video too large. Maximum size is 50MB.', Language.KM)).toBe(
      'វីដេអូមានទំហំធំពេក។ ទំហំអតិបរមាគឺ 50MB។',
    );
  });

  it('translates the OTP-not-found-or-expired message thrown from the service layer', () => {
    expect(translateMessage('OTP request not found or expired', Language.KM)).toBe(
      'រកមិនឃើញការស្នើសុំ OTP ឬបានផុតកំណត់ហើយ',
    );
  });

  it('translates the other OTP verification failure literals', () => {
    expect(translateMessage('Invalid OTP', Language.KM)).toBe('កូដ OTP មិនត្រឹមត្រូវ');
    expect(translateMessage('Invalid verification code', Language.KM)).toBe(
      'កូដផ្ទៀងផ្ទាត់មិនត្រឹមត្រូវ',
    );
    expect(translateMessage('Too many attempts, request a new code', Language.KM)).toBe(
      'ព្យាយាមច្រើនដងពេក សូមស្នើសុំកូដថ្មី',
    );
    expect(translateMessage('OTP expired', Language.KM)).toBe('កូដ OTP បានផុតកំណត់ហើយ');
    expect(translateMessage('Verification failed', Language.KM)).toBe('ការផ្ទៀងផ្ទាត់បរាជ័យ');
  });

  it('translates the missing service-code header message', () => {
    expect(translateMessage('service-code header is required', Language.EN)).toBe(
      'service-code header is required',
    );
    expect(translateMessage('service-code header is required', Language.KM)).toBe(
      'តម្រូវឱ្យមាន header service-code',
    );
  });

  it('translates the rate-limit template by substituting the wait time', () => {
    expect(
      translateMessage(
        'Too many OTP requests. Please wait 45 seconds before trying again.',
        Language.KM,
      ),
    ).toBe('សំណើ OTP ច្រើនពេក។ សូមរង់ចាំ 45 វិនាទី មុននឹងព្យាយាមម្តងទៀត។');
  });
});

describe('translateMessage: account deletion', () => {
  it('translates the too-new message and keeps the date', () => {
    const message =
      'Account must be at least 30 days old to be deleted. You can delete it on or after 2026-12-25 10:00:00';

    const translated = translateMessage(message, Language.KM);

    expect(translated).not.toBe(message);
    expect(translated).toContain('2026-12-25 10:00:00');
  });

  it.each([
    'reason is required',
    'reason must be at most 500 characters',
    'Account deleted successfully',
  ])('has a Khmer translation for "%s"', (message) => {
    expect(translateMessage(message, Language.KM)).not.toBe(message);
  });
});
