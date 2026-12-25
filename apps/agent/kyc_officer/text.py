"""What is said word for word, and how text is changed on its way to the model and to the voice."""

import re
from dataclasses import dataclass

from livekit.agents import llm


@dataclass(frozen=True)
class Lines:
    """Approved text. It is never generated, so a user always hears it in full and unchanged."""

    opening: str
    # Who is speaking, without and with a name. Both say that it is an AI.
    me: str
    named: str
    recorded: str
    not_recorded: str
    finished: str
    time_up: str
    goodbye: str
    declaration: str
    # Instead of the opening, when the user only changed between chat, voice and video.
    again: str
    # What differs where nothing is spoken.
    chat_opening: str
    chat_time_up: str
    chat_goodbye: str


LINES: dict[str, Lines] = {
    "fa": Lines(
        opening="سلام، وقتتون بخیر. {me}، و {recording}. احراز هویتتون رو خودم قدم‌به‌قدم باهاتون انجام می‌دم؛ هر جا لازم باشه کاری روی صفحه انجام بدید، همون بخش رو خودم براتون باز می‌کنم.",
        me="من دستیار هوش مصنوعی {platform} هستم، نه یه آدم واقعی",
        named="من {name} هستم، دستیار هوش مصنوعی {platform}، نه یه آدم واقعی",
        recorded="این تماس، همون‌طور که قبول کردید، ضبط می‌شه",
        not_recorded="این تماس ضبط نمی‌شه",
        finished="کار شما تموم شد، ممنون از همراهی‌تون. مدارکتون رو یه همکار بررسی می‌کنه و نتیجه رو {platform} بهتون خبر می‌ده. روزتون بخیر.",
        time_up="وقت این تماس تموم شد. می‌تونید بقیه‌اش رو خودتون روی صفحه ادامه بدید، یا دوباره تماس بگیرید تا با هم ادامه بدیم. روزتون بخیر.",
        goodbye="باشه، تماس رو قطع می‌کنم. هر وقت خواستید از همین‌جا ادامه می‌دیم، یا می‌تونید خودتون روی صفحه ادامه بدید. روزتون بخیر.",
        declaration="جمله‌ای که باید بخونید اینه: {text} هر وقت آماده بودید، شروع ضبط رو بزنید و از روی صفحه بخونید.",
        again="دوباره در خدمتتونم؛ دستیار هوش مصنوعی {platform}.",
        chat_opening="سلام، وقتتون بخیر. {me}. احراز هویتتون رو خودم قدم‌به‌قدم باهاتون انجام می‌دم؛ هر جا لازم باشه کاری روی صفحه انجام بدید، همون بخش رو خودم براتون باز می‌کنم.",
        chat_time_up="وقت این گفت‌وگو تموم شد. می‌تونید بقیه‌اش رو خودتون روی صفحه ادامه بدید، یا دوباره گفت‌وگو رو باز کنید تا با هم ادامه بدیم. روزتون بخیر.",
        chat_goodbye="باشه، گفت‌وگو رو می‌بندم. هر وقت خواستید از همین‌جا ادامه می‌دیم، یا می‌تونید خودتون روی صفحه ادامه بدید. روزتون بخیر.",
    ),
    "ar": Lines(
        opening="مرحباً بك. {me}، {recording}. سأُجري معك التحقق من هويتك خطوة بخطوة، وكلما لزم أن تفعل شيئاً على الشاشة فتحتُ لك الجزء المطلوب بنفسي.",
        me="أنا المساعد الذكي لدى {platform}، ولست شخصاً حقيقياً",
        named="أنا {name}، المساعد الذكي لدى {platform}، ولست شخصاً حقيقياً",
        recorded="وهذه المكالمة تُسجَّل بموافقتك",
        not_recorded="وهذه المكالمة غير مسجَّلة",
        finished="لقد أكملت جميع الخطوات، شكراً لك. سيراجع أحد الموظفين مستنداتك، وستصلك النتيجة من {platform}. مع السلامة.",
        time_up="انتهى وقت هذه المكالمة. يمكنك إكمال الباقي بنفسك على الشاشة، أو الاتصال مرة أخرى لنكمل معاً. مع السلامة.",
        goodbye="حسناً، سأنهي المكالمة. نكمل من حيث توقفنا متى شئت، أو يمكنك المتابعة بنفسك على الشاشة. مع السلامة.",
        declaration="هذه هي الجملة التي ستقرؤها: {text} عندما تكون مستعداً، ابدأ التسجيل واقرأها من الشاشة.",
        again="أنا معك من جديد، المساعد الذكي لدى {platform}.",
        chat_opening="مرحباً بك. {me}. سأُجري معك التحقق من هويتك خطوة بخطوة، وكلما لزم أن تفعل شيئاً على الشاشة فتحتُ لك الجزء المطلوب بنفسي.",
        chat_time_up="انتهى وقت هذه المحادثة. يمكنك إكمال الباقي بنفسك على الشاشة، أو فتح المحادثة مرة أخرى لنكمل معاً. مع السلامة.",
        chat_goodbye="حسناً، سأغلق المحادثة. نكمل من حيث توقفنا متى شئت، أو يمكنك المتابعة بنفسك على الشاشة. مع السلامة.",
    ),
    "en": Lines(
        opening="Hello. {me}, and this call is {recording}. I'll take you through your identity verification myself, one step at a time. Whenever something has to be done on your screen, I'll open it for you.",
        me="I'm the AI assistant of {platform}. I'm not a real person",
        named="I'm {name}, the AI assistant of {platform}. I'm not a real person",
        recorded="recorded, as you agreed",
        not_recorded="not recorded",
        finished="That was the last step. Thank you. A member of staff will review your documents, and {platform} will tell you the result. Goodbye.",
        time_up="The time for this call is up. You can finish the rest by yourself on the screen, or call again and we'll go on together. Goodbye.",
        goodbye="All right, I'll end the call. We can go on from here whenever you like, or you can carry on by yourself on the screen. Goodbye.",
        declaration="This is the sentence to read out: {text} When you are ready, start the recording and read it from the screen.",
        again="I'm with you again, the AI assistant of {platform}.",
        chat_opening="Hello. {me}. I'll take you through your identity verification myself, one step at a time. Whenever something has to be done on your screen, I'll open it for you.",
        chat_time_up="The time for this chat is up. You can finish the rest by yourself on the screen, or open the chat again and we'll go on together. Goodbye.",
        chat_goodbye="All right, I'll close the chat. We can go on from here whenever you like, or you can carry on by yourself on the screen. Goodbye.",
    ),
    "fr": Lines(
        opening="Bonjour. {me}, et cet appel {recording}. Je vais mener avec vous la vérification de votre identité, une étape après l'autre. Dès qu'il faudra faire quelque chose à l'écran, je l'ouvrirai pour vous.",
        me="Je suis l'assistant IA de {platform}. Je ne suis pas une vraie personne",
        named="Je suis {name}, l'assistant IA de {platform}. Je ne suis pas une vraie personne",
        recorded="est enregistré, comme vous l'avez accepté",
        not_recorded="n'est pas enregistré",
        finished="C'était la dernière étape, merci. Un membre de l'équipe va examiner vos documents, et {platform} vous communiquera le résultat. Au revoir.",
        time_up="Le temps prévu pour cet appel est écoulé. Vous pouvez terminer le reste vous-même à l'écran, ou rappeler pour que nous continuions ensemble. Au revoir.",
        goodbye="Très bien, je mets fin à l'appel. Nous reprendrons ici quand vous le souhaitez, ou vous pouvez continuer vous-même à l'écran. Au revoir.",
        declaration="Voici la phrase à lire : {text} Quand vous êtes prêt, lancez l'enregistrement et lisez-la à l'écran.",
        again="Me revoici, l'assistant IA de {platform}.",
        chat_opening="Bonjour. {me}. Je vais mener avec vous la vérification de votre identité, une étape après l'autre. Dès qu'il faudra faire quelque chose à l'écran, je l'ouvrirai pour vous.",
        chat_time_up="Le temps prévu pour cette conversation est écoulé. Vous pouvez terminer le reste vous-même à l'écran, ou rouvrir la conversation pour que nous continuions ensemble. Au revoir.",
        chat_goodbye="Très bien, je ferme la conversation. Nous reprendrons ici quand vous le souhaitez, ou vous pouvez continuer vous-même à l'écran. Au revoir.",
    ),
}


# What the officer says about the live camera picture, by the code that the platform's own software gives it (SIGHT_GUIDE
# in the API). Approved like the lines above, and not generated: a hint has to come at once and mean one thing. None of
# them says that the officer sees anything.
HINTS: dict[str, dict[str, str]] = {
    "fa": {
        "GOOD": "خوبه؛ همین‌طور ثابت نگه دارید و عکس رو بگیرید.",
        "TOO_DARK": "تصویر تاریکه؛ لطفاً نور رو بیشتر کنید یا نزدیک پنجره برید.",
        "TOO_BRIGHT": "نور خیلی زیاده؛ لطفاً از نور مستقیم فاصله بگیرید.",
        "NO_DOCUMENT": "مدرک هنوز توی تصویر دیده نمی‌شه؛ لطفاً وسط کادر بذاریدش.",
        "TOO_FAR": "مدرک دوره؛ لطفاً نزدیک‌ترش بیارید تا کادر رو پر کنه.",
        "CROPPED": "یه قسمت از مدرک بیرون از تصویره؛ هر چهار گوشه باید توی کادر باشه.",
        "TILTED": "مدرک کج افتاده؛ لطفاً دوربین رو صاف بالای مدرک نگه دارید.",
        "GLARE": "نور روی مدرک افتاده؛ یه کم کجش کنید یا از چراغ فاصله بگیرید.",
        "NO_PORTRAIT": "عکس روی مدرک دیده نمی‌شه؛ لطفاً همون رویی رو نشون بدید که عکس داره.",
        "FACE_NOT_VISIBLE": "صورتتون توی تصویر دیده نمی‌شه؛ لطفاً دوربین رو هم‌سطح چشم‌هاتون نگه دارید.",
        "MORE_THAN_ONE_FACE": "بیشتر از یه نفر توی تصویره؛ لطفاً فقط خودتون توی کادر باشید.",
        "FACE_TOO_FAR": "صورتتون دوره؛ لطفاً نزدیک‌تر بیاید تا بیضی رو پر کنه.",
        "FACE_TURNED": "لطفاً مستقیم به دوربین نگاه کنید.",
        "FACE_OFF_CENTRE": "لطفاً صورتتون رو وسط بیضی بیارید.",
    },
    "ar": {
        "GOOD": "ممتاز، اثبت هكذا والتقط الصورة.",
        "TOO_DARK": "الصورة معتمة، زِد الإضاءة من فضلك أو اقترب من نافذة.",
        "TOO_BRIGHT": "الإضاءة قوية جداً، ابتعد عن الضوء المباشر من فضلك.",
        "NO_DOCUMENT": "المستند لا يظهر في الصورة بعد، ضعه في وسط الإطار من فضلك.",
        "TOO_FAR": "المستند بعيد، قرّبه حتى يملأ الإطار من فضلك.",
        "CROPPED": "جزء من المستند خارج الصورة، يجب أن تظهر الزوايا الأربع في الإطار.",
        "TILTED": "المستند مائل، أمسك الكاميرا مستقيمة فوقه من فضلك.",
        "GLARE": "هناك انعكاس للضوء على المستند، أمِله قليلاً أو ابتعد عن المصباح.",
        "NO_PORTRAIT": "الصورة الشخصية على المستند لا تظهر، اعرض الوجه الذي فيه الصورة من فضلك.",
        "FACE_NOT_VISIBLE": "وجهك لا يظهر في الصورة، أمسك الكاميرا بمستوى عينيك من فضلك.",
        "MORE_THAN_ONE_FACE": "يظهر أكثر من شخص في الصورة، يجب أن تكون وحدك في الإطار.",
        "FACE_TOO_FAR": "وجهك بعيد، اقترب حتى يملأ الشكل البيضاوي من فضلك.",
        "FACE_TURNED": "انظر إلى الكاميرا مباشرة من فضلك.",
        "FACE_OFF_CENTRE": "ضع وجهك في وسط الشكل البيضاوي من فضلك.",
    },
    "en": {
        "GOOD": "That looks good. Hold still and take the photo.",
        "TOO_DARK": "The picture is too dark. Please turn on a light or move to a window.",
        "TOO_BRIGHT": "The picture is too bright. Please move away from direct light.",
        "NO_DOCUMENT": "The document isn't in the picture yet. Please put it in the middle of the frame.",
        "TOO_FAR": "The document is too far away. Please bring it closer, until it fills the frame.",
        "CROPPED": "Part of the document is outside the picture. All four corners need to be in the frame.",
        "TILTED": "The document is at an angle. Please hold the camera straight above it.",
        "GLARE": "There's a reflection on the document. Tilt it a little, or move away from the lamp.",
        "NO_PORTRAIT": "The photo on the document isn't visible. Please show the side with the photo.",
        "FACE_NOT_VISIBLE": "Your face isn't in the picture. Please hold the camera at eye level.",
        "MORE_THAN_ONE_FACE": "There's more than one person in the picture. Please make sure only you are in the frame.",
        "FACE_TOO_FAR": "Your face is too far away. Please come closer, until it fills the oval.",
        "FACE_TURNED": "Please look straight at the camera.",
        "FACE_OFF_CENTRE": "Please move your face into the middle of the oval.",
    },
    "fr": {
        "GOOD": "C'est bien. Ne bougez plus et prenez la photo.",
        "TOO_DARK": "L'image est trop sombre. Allumez une lumière ou approchez-vous d'une fenêtre, s'il vous plaît.",
        "TOO_BRIGHT": "L'image est trop claire. Éloignez-vous de la lumière directe, s'il vous plaît.",
        "NO_DOCUMENT": "Le document n'apparaît pas encore à l'image. Placez-le au centre du cadre, s'il vous plaît.",
        "TOO_FAR": "Le document est trop loin. Rapprochez-le jusqu'à ce qu'il remplisse le cadre, s'il vous plaît.",
        "CROPPED": "Une partie du document est hors de l'image. Les quatre coins doivent être dans le cadre.",
        "TILTED": "Le document est de travers. Tenez l'appareil bien droit au-dessus, s'il vous plaît.",
        "GLARE": "Il y a un reflet sur le document. Inclinez-le un peu ou éloignez-vous de la lampe.",
        "NO_PORTRAIT": "La photo du document n'est pas visible. Montrez le côté avec la photo, s'il vous plaît.",
        "FACE_NOT_VISIBLE": "Votre visage n'apparaît pas à l'image. Tenez l'appareil à hauteur des yeux, s'il vous plaît.",
        "MORE_THAN_ONE_FACE": "Il y a plus d'une personne à l'image. Vous devez être seul dans le cadre.",
        "FACE_TOO_FAR": "Votre visage est trop loin. Approchez-vous jusqu'à ce qu'il remplisse l'ovale, s'il vous plaît.",
        "FACE_TURNED": "Regardez bien la caméra en face, s'il vous plaît.",
        "FACE_OFF_CENTRE": "Placez votre visage au centre de l'ovale, s'il vous plaît.",
    },
}


def short(language: str) -> str:
    """"fa-IR" and "fa" are one language here."""
    found = language.lower().split("-")[0]
    return found if found in LINES else "en"


# ---- On its way to the model

# The words for the digits, as people say a number one digit at a time.
_DIGIT_WORDS = {
    "0": "صفر zero oh zéro",
    "1": "یک یه واحد one un",
    "2": "دو اثنان اثنين two deux",
    "3": "سه ثلاثة ثلاث three trois",
    "4": "چهار چار أربعة أربع four quatre",
    "5": "پنج خمسة خمس five cinq",
    "6": "شش شیش ستة ست six",
    "7": "هفت سبعة سبع seven sept",
    "8": "هشت ثمانية ثماني eight huit",
    "9": "نه تسعة تسع nine neuf",
}
_DIGIT = {word: digit for digit, words in _DIGIT_WORDS.items() for word in words.split()}
_ONE = rf"(?:\d|\b(?:{'|'.join(sorted(_DIGIT, key=len, reverse=True))})\b)"
_SAID = re.compile(_ONE, re.IGNORECASE)
_NUMBER = re.compile(rf"{_ONE}(?:[\s\-–./،,]*{_ONE}){{5,}}", re.IGNORECASE)


def without_numbers(text: str, mark: str = "[number removed]") -> str:
    """Six digits or more, written or spoken one by one: a document, card or phone number, or a date of birth."""
    return _NUMBER.sub(mark, text)


def figures(text: str) -> str:
    """The digits in what someone said, in order: written in any of the three scripts, or spoken one by one as words."""
    return "".join(_DIGIT.get(found.lower()) or str(int(found)) for found in _SAID.findall(text))


def for_model(chat: llm.ChatContext) -> llm.ChatContext:
    """The conversation as the language model may see it where the platform keeps the user's details from the officer.
    The original is left alone."""
    items: list[llm.ChatItem] = []
    for item in chat.items:
        if isinstance(item, llm.ChatMessage) and item.role in ("user", "assistant"):
            # Joined first: a number may have been cut in two by a pause. The officer's own words can hold the code of the declaration.
            item = item.model_copy(update={"content": [without_numbers(" ".join(c for c in item.content if isinstance(c, str)))]})
        items.append(item)
    return llm.ChatContext(items)


# ---- On its way to the voice

_AND = {"fa": " و ", "ar": " و ", "en": " and ", "fr": " et "}
_PERCENT = {"fa": " درصد", "ar": " بالمئة", "en": " percent", "fr": " pour cent"}
# Letters typed on an Arabic keyboard, and Arabic digits, the way Iran writes them. From the live
# avatar service (`wingobingoaipresentor/src/util/persian.js`, iranianScript).
_IRANIAN = {"ي": "ی", "ى": "ی", "ك": "ک", "ـ": "", **{chr(0x0660 + i): chr(0x06F0 + i) for i in range(10)}}


def for_voice(language: str) -> dict[int, str]:
    """For `str.translate`. Character by character, because the text arrives in pieces.
    `<`, `>` and `&` are dropped or spoken: Azure's plugin puts the text into SSML without escaping it."""
    table = {"<": " ", ">": " ", "&": _AND[language], "%": _PERCENT[language], "٪": _PERCENT[language], "*": "", "#": ""}
    return str.maketrans({**table, **(_IRANIAN if language == "fa" else {})})
