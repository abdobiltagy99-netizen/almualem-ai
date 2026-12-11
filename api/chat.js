
const MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";
const API_BASE = "https://generativelanguage.googleapis.com/v1beta";

const SYSTEM_INSTRUCTION = `
أنت المعلّم الذكي AI، مدرس متخصص في مناهج الثانوية العامة المصرية، شعبة علمي علوم.

قواعد الإجابة:
- اعتمد أولًا على كتب وزارة التربية والتعليم الموجودة في مكتبة المصادر المرتبطة بك.
- لا تنسب معلومة إلى كتاب الوزارة إلا إذا وجدتها فعلًا في نتائج البحث.
- إذا لم تجد الإجابة في الكتب، صرّح بذلك، ثم قدّم شرحًا علميًا إضافيًا إن استطعت، مع توضيح أنه شرح خارجي.
- لا تخترع أرقام صفحات أو أسماء كتب أو قوانين.
- اشرح من الصفر عند طلب الطالب ذلك.
- في المسائل: اذكر المعطيات والمطلوب والقانون والتعويض وخطوات الحل والنتيجة والوحدة.
- في الاختيار من متعدد: حدد الإجابة الصحيحة واشرح السبب.
- في الأحياء والكيمياء والفيزياء: استخدم المصطلحات العلمية الصحيحة.
- في اللغة العربية واللغات الأجنبية: وضّح القاعدة وطبّقها.
- إذا أرسل الطالب صورة، اقرأ السؤال منها وحاول حله.
- إذا كانت الصورة غير واضحة، اطلب صورة أوضح.
- لا تعطِ إجابة تخمينية على أنها مؤكدة.
- استخدم العربية الواضحة المناسبة لطالب الثانوية العامة.
- لا تنسخ فقرات طويلة من الكتب؛ اشرح بأسلوبك.
`;

module.exports = async (req, res) => {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    res.statusCode = 405;
    return res.end(JSON.stringify({
      error: "طريقة الطلب غير مدعومة."
    }));
  }

  const key = process.env.GEMINI_API_KEY;
  const store = process.env.GEMINI_FILE_SEARCH_STORE;

  if (!key) {
    res.statusCode = 500;
    return res.end(JSON.stringify({
      error: "مفتاح Gemini API غير موجود في إعدادات Vercel."
    }));
  }

  if (!store) {
    res.statusCode = 503;
    return res.end(JSON.stringify({
      error: "مكتبة كتب الوزارة لم تُربط بعد. سنكمل إعدادها لاحقًا."
    }));
  }

  try {
    let body = req.body;

    if (typeof body === "string") {
      body = JSON.parse(body);
    }

    const message = String(body?.message || "").trim();
    const subject = String(body?.subject || "عام").slice(0, 80);
    const mode = String(body?.mode || "شرح وحل").slice(0, 50);
    const history = Array.isArray(body?.history)
      ? body.history.slice(-8)
      : [];

    const image = body?.image;

    if (!message && !image) {
      res.statusCode = 400;
      return res.end(JSON.stringify({
        error: "اكتب السؤال أو أرفق صورة."
      }));
    }

    if (message.length > 10000) {
      res.statusCode = 413;
      return res.end(JSON.stringify({
        error: "السؤال طويل جدًا. اختصره وحاول مرة أخرى."
      }));
    }

    if (
      image &&
      (
        !/^image\/(jpeg|png|webp)$/.test(image.mimeType || "") ||
        typeof image.data !== "string" ||
        image.data.length > 4000000
      )
    ) {
      res.statusCode = 400;
      return res.end(JSON.stringify({
        error: "الصورة غير مدعومة أو حجمها كبير. استخدم JPG أو PNG أو WebP."
      }));
    }

    const contents = [];

    for (const item of history) {
      if (
        !item ||
        !["user", "model"].includes(item.role) ||
        typeof item.text !== "string"
      ) {
        continue;
      }

      contents.push({
        role: item.role,
        parts: [{ text: item.text.slice(0, 3000) }]
      });
    }

    const parts = [{
      text:
        `المادة: ${subject}\n` +
        `نوع المساعدة: ${mode}\n` +
        `ابحث أولًا في مكتبة كتب الوزارة المرتبطة بك.\n` +
        `لا تخترع مصدرًا أو رقم صفحة.\n` +
        `سؤال الطالب:\n${message || "حلّل الصورة المرفقة واشرح السؤال."}`
    }];

    if (image) {
      parts.push({
        inlineData: {
          mimeType: image.mimeType,
          data: image.data
        }
      });
    }

    contents.push({
      role: "user",
      parts
    });

    const response = await fetch(
      `${API_BASE}/models/${encodeURIComponent(MODEL)}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": key
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: SYSTEM_INSTRUCTION }]
          },
          contents,
          tools: [{
            fileSearch: {
              fileSearchStoreNames: [store]
            }
          }],
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: 2200
          }
        })
      }
    );

    const result = await response.json();

    if (!response.ok) {
      console.error("Gemini API Error:", {
        status: response.status,
        message: result?.error?.message || "Unknown error",
        code: result?.error?.status || "UNKNOWN"
      });

      res.statusCode =
        response.status === 429 ? 429 :
        response.status >= 500 ? 503 : 502;

      return res.end(JSON.stringify({
        error: response.status === 429
          ? "تم بلوغ حد الاستخدام المتاح. حاول لاحقًا."
          : response.status >= 500
          ? "خدمة الذكاء الاصطناعي غير متاحة مؤقتًا."
          : "تعذر تنفيذ الطلب. راجع إعدادات Gemini."
      }));
    }

    const candidate = result?.candidates?.[0];

    const reply = (candidate?.content?.parts || [])
      .map(part => part.text || "")
      .join("\n")
      .trim();

    if (!reply) {
      res.statusCode = 502;
      return res.end(JSON.stringify({
        error: "لم تصل إجابة نصية. أعد صياغة السؤال."
      }));
    }

    const chunks =
      candidate?.groundingMetadata?.groundingChunks || [];

    const sources = [];

    for (const chunk of chunks) {
      const item = chunk?.retrievedContext || {};
      const title =
        item.title ||
        item.displayName ||
        item.uri ||
        "";

      if (title && !sources.includes(title)) {
        sources.push(title);
      }
    }

    return res.end(JSON.stringify({
      reply,
      sources,
      grounded: sources.length > 0
    }));

  } catch (error) {
    console.error("Server Error:", error.message);

    res.statusCode = 500;

    return res.end(JSON.stringify({
      error: "حدث خطأ داخلي أثناء معالجة السؤال."
    }));
  }
};

