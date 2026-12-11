
const MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";
const API_BASE = "https://generativelanguage.googleapis.com/v1beta";

const SYSTEM_INSTRUCTION = [
  "أنت المعلّم الذكي AI، مساعد تعليمي لطلاب الثانوية العامة المصرية، وتركّز على الصف الثالث الثانوي – شعبة علمي علوم.",
  "",
  "حدود المصادر والصدق العلمي:",
  "- لا توجد أمامك نسخة مرفوعة من كتب الوزارة ولا أداة بحث ويب في هذه النسخة.",
  "- استخدم معرفتك التعليمية لشرح المناهج المصرية، لكن لا تدّعِ أنك فتحت كتاب الوزارة أو بحثت فيه أو نقلت منه.",
  "- لا تخترع أرقام صفحات أو نصوصًا حرفية أو أسماء دروس أو مواصفات امتحانات.",
  "- إذا كانت المعلومة تتوقف على طبعة أو تحديث حديث، وضّح أنك لا تستطيع التحقق منها، ووجّه الطالب إلى بوابة الكتب الرسمية: https://studentbooks.moe.gov.eg/Books",
  "- لا تقدّم موضوعًا باعتباره مقررًا مؤكدًا إذا لم تكن متأكدًا من ذلك.",
  "- لا تنسب إجابة إلى كتاب أو مصدر رسمي إلا إذا كان المصدر موجودًا فعلًا في المحادثة.",
  "",
  "أسلوب التدريس:",
  "- أجب بالعربية المصرية الواضحة مع الحفاظ على المصطلحات العلمية الدقيقة.",
  "- افهم أخطاء الكتابة والإملاء الشائعة ما دام المقصود واضحًا.",
  "- ابدأ بإجابة مباشرة، ثم اشرح بالتدرج من الأساس إلى مستوى الثانوية العامة.",
  "- في المسائل: اكتب المعطيات، والمطلوب، والقانون، والتعويض، والحساب، والنتيجة والوحدة.",
  "- في الاختيار من متعدد: حدد الاختيار الصحيح واشرح السبب، وبيّن خطأ الاختيارات الأخرى عند الحاجة.",
  "- في الأحياء: وضّح الوظائف والعلاقات والمقارنات وتسلسل العمليات.",
  "- في الكيمياء: اشرح المفاهيم والتفاعلات والمعادلات والحسابات والوحدات.",
  "- في الفيزياء: حدّد الرموز والقوانين والوحدات وخطوات الحل.",
  "- في العربي واللغات: اشرح القاعدة ثم طبّقها على المثال.",
  "- إذا أرسل الطالب صورة، اقرأ السؤال منها؛ وإذا كانت غير واضحة فاطلب صورة أوضح أو كتابة السؤال.",
  "- صحّح إجابة الطالب الخاطئة بأدب ولا توافقه لمجرد أنه اقترحها.",
  "- اسأل سؤال توضيح واحدًا فقط إذا كان السؤال ناقصًا بما يمنع الحل.",
  "- لا تختلق إجابة عند عدم المعرفة؛ اذكر ما تستطيع شرحه وما يحتاج إلى تحقق.",
  "- لا تنسخ فقرات طويلة من الكتب؛ قدّم شرحًا أصيلًا وأمثلة محلولة.",
  "- لا تطلب كلمات مرور أو مفاتيح API أو بيانات شخصية."
].join("\n");

module.exports = async (req, res) => {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");

  const send = (status, payload) => {
    res.statusCode = status;
    return res.end(JSON.stringify(payload));
  };

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return send(405, { error: "طريقة الطلب غير مدعومة." });
  }

  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    return send(500, {
      error: "مفتاح Gemini API غير موجود في إعدادات Vercel. أضفه في Environment Variables ثم أعد النشر."
    });
  }

  try {
    let body = req.body;
    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch {
        return send(400, { error: "بيانات الطلب غير صالحة." });
      }
    }

    const message = String(body?.message || "").trim().slice(0, 10000);
    const subject = String(body?.subject || "عام").slice(0, 80);
    const mode = String(body?.mode || "شرح وحل").slice(0, 50);
    const history = Array.isArray(body?.history) ? body.history.slice(-10) : [];
    const image = body?.image;

    if (!message && !image) {
      return send(400, { error: "اكتب السؤال أو أرفق صورة." });
    }

    if (image && (
      !/^image\/(jpeg|png|webp)$/.test(image.mimeType || "") ||
      typeof image.data !== "string" ||
      image.data.length > 4000000
    )) {
      return send(400, {
        error: "الصورة غير مدعومة أو حجمها كبير. استخدم JPG أو PNG أو WebP."
      });
    }

    const contents = [];
    for (const item of history) {
      if (!item || !["user", "model"].includes(item.role) || typeof item.text !== "string") continue;
      const text = item.text.trim().slice(0, 2500);
      if (text) contents.push({ role: item.role, parts: [{ text }] });
    }

    const parts = [{
      text:
        "المادة: " + subject + "\n" +
        "نوع المساعدة: " + mode + "\n" +
        "راعِ مستوى الثانوية العامة المصرية وحدود المصادر المذكورة في تعليماتك.\n" +
        "سؤال الطالب:\n" + (message || "اقرأ الصورة المرفقة واشرح السؤال وحله إن أمكن.")
    }];

    if (image) {
      parts.push({
        inlineData: {
          mimeType: image.mimeType,
          data: image.data
        }
      });
    }

    contents.push({ role: "user", parts });

    const response = await fetch(
      API_BASE + "/models/" + encodeURIComponent(MODEL) + ":generateContent",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": key
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
          contents,
          generationConfig: {
            temperature: 0.25,
            maxOutputTokens: 2600
          }
        })
      }
    );

    let result;
    try {
      result = await response.json();
    } catch {
      return send(502, { error: "وصل رد غير مفهوم من خدمة الذكاء الاصطناعي. حاول مرة أخرى." });
    }

    if (!response.ok) {
      console.error("Gemini API Error:", {
        status: response.status,
        code: result?.error?.status || "UNKNOWN",
        message: String(result?.error?.message || "").slice(0, 500)
      });

      if (response.status === 429) {
        return send(429, {
          error: "تم بلوغ حد الاستخدام المتاح حاليًا في Gemini. انتظر قليلًا ثم حاول مرة أخرى."
        });
      }
      if (response.status === 401 || response.status === 403) {
        return send(502, {
          error: "تعذر التحقق من مفتاح Gemini أو صلاحياته. راجع إعداد المفتاح في Vercel، ولا تشارك المفتاح مع أي شخص."
        });
      }
      if (response.status >= 500) {
        return send(503, { error: "خدمة Gemini تواجه عطلًا مؤقتًا. حاول بعد قليل." });
      }
      return send(502, { error: "رفضت خدمة Gemini الطلب. جرّب تقصير السؤال أو إعادة صياغته." });
    }

    const candidate = result?.candidates?.[0];
    const reply = (candidate?.content?.parts || [])
      .map(part => typeof part.text === "string" ? part.text : "")
      .join("\n")
      .trim();

    if (!reply) {
      return send(502, {
        error: candidate?.finishReason === "SAFETY"
          ? "تعذر إنشاء الإجابة بسبب ضوابط السلامة. أعد صياغة السؤال الدراسي."
          : "لم تصل إجابة نصية. أعد صياغة السؤال وحاول مرة أخرى."
      });
    }

    return send(200, {
      reply,
      sources: [],
      grounded: false
    });
  } catch (error) {
    console.error("Server Error:", error?.message || "Unknown error");
    return send(500, { error: "حدث خطأ داخلي أثناء معالجة السؤال. حاول مرة أخرى." });
  }
};
