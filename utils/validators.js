/**
 * Security Validators
 * Utility functions for validating data structures and API responses
 */

export function validateGeminiResponse(data) {
    if (!data || typeof data !== 'object') return null;
    const candidate = data?.candidates?.[0];
    if (!candidate || typeof candidate !== 'object') return null;
    const content = candidate?.content;
    if (!content || typeof content !== 'object') return null;
    const parts = content?.parts;
    if (!Array.isArray(parts) || parts.length === 0) return null;
    const text = parts[0]?.text;
    return typeof text === 'string' ? text.trim() : null;
}

export function validateApiKey(key) {
    if (typeof key !== 'string') return false;
    // Basic structural validation for Gemini API keys
    return /^[A-Za-z0-9_-]{20,}$/.test(key);
}

export function validateModel(model) {
    const validModels = new Set([
        'gemini-2.0-flash-exp',
        'gemini-2.5-flash',
        'gemini-pro',
        'gemini-pro-vision'
    ]);
    return validModels.has(model);
}

export function validateLanguage(lang) {
    if (typeof lang !== 'string') return 'en';
    const validLangs = new Set(['en', 'es', 'fr', 'de', 'it', 'pt', 'nl', 'pl', 'ru', 'ja', 'ko', 'zh']);
    return validLangs.has(lang.toLowerCase()) ? lang.toLowerCase() : 'en';
}

export function sanitizeText(text) {
    if (typeof text !== 'string') return '';
    // Basic XSS prevention
    return text.replace(/[<>]/g, '');
}