export class AIService {
  static async isAIAvailable() {
    return !!(window.ai && 
             window.ai.summarizer && 
             window.ai.translator && 
             window.ai.proofreader);
  }

  static async summarizeContent(content, options = {}) {
    if (!window.ai?.summarizer) throw new Error('Summarizer API no disponible');
    
    const defaultOptions = {
      format: 'bullet_points',
      length: 'medium',
      focus: 'main_points'
    };
    
    return await window.ai.summarizer.summarize(content, { ...defaultOptions, ...options });
  }

  static async translateText(text, targetLanguage, options = {}) {
    if (!window.ai?.translator) throw new Error('Translator API no disponible');
    
    return await window.ai.translator.translate(text, {
      targetLanguage,
      ...options
    });
  }

  static async proofreadText(text) {
    if (!window.ai?.proofreader) throw new Error('Proofreader API no disponible');
    
    const result = await window.ai.proofreader.fix(text);
    return result.correctedText;
  }

  static async rewriteText(text, style = 'professional') {
    if (!window.ai?.rewriter) throw new Error('Rewriter API no disponible');
    
    const result = await window.ai.rewriter.rewrite(text, { style });
    return result.rewrittenText;
  }
}