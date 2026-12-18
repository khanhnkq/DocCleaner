// DocCleaner Feedback & Bug Report Endpoint — paste future Google Apps Script /exec URL here.
(function (global) {
  const FEEDBACK_ENDPOINT = 'https://script.google.com/macros/s/AKfycbxof_X_89aD5F9sYzrPzecgfb5XSDph8XTm6jNQgwnBd52O5vkVKjKn8x_1iSodQ6nfTw/exec';

  global.DOCCLEANER_FEEDBACK_ENDPOINT = FEEDBACK_ENDPOINT;
  global.getDocCleanerFeedbackEndpoint = function () {
    return global.DOCCLEANER_FEEDBACK_ENDPOINT || '';
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      DOCCLEANER_FEEDBACK_ENDPOINT: FEEDBACK_ENDPOINT,
      getDocCleanerFeedbackEndpoint: global.getDocCleanerFeedbackEndpoint
    };
  }
})(typeof window !== 'undefined' ? window : globalThis);
