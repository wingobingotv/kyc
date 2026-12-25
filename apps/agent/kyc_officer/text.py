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
        opening="سلام، وقتتون بخیر. {me}، و {recording}. اینجام که توی مراحل احراز هویت روی صفحه کمکتون کنم. لطفاً شماره‌های مدارکتون رو برای من نخونید؛ فقط روی صفحه واردشون کنید.",
        me="من دستیار هوش مصنوعی {platform} هستم، نه یه آدم واقعی",
        named="من {name} هستم، دستیار هوش مصنوعی {platform}، نه یه آدم واقعی",
        recorded="این تماس، همون‌طور که قبول کردید، ضبط می‌شه",
        not_recorded="این تماس ضبط نمی‌شه",
        finished="کار شما تموم شد، ممنون از همراهی‌تون. مدارکتون رو یه همکار بررسی می‌کنه و نتیجه رو {platform} بهتون خبر می‌ده. روزتون بخیر.",
        time_up="وقت این تماس تموم شد. می‌تونید همین مرحله رو روی صفحه ادامه بدید، یا اگه لازم بود دوباره تماس بگیرید. روزتون بخیر.",
        goodbye="باشه، تماس رو قطع می‌کنم. می‌تونید هر وقت خواستید از همین مرحله ادامه بدید. روزتون بخیر.",
        declaration="جمله‌ای که باید بخونید اینه: {text} هر وقت آماده بودید، شروع ضبط رو بزنید و از روی صفحه بخونید.",
        again="دوباره در خدمتتونم؛ دستیار هوش مصنوعی {platform}.",
        chat_opening="سلام، وقتتون بخیر. {me}. اینجام که توی مراحل احراز هویت روی صفحه کمکتون کنم. لطفاً شماره‌های مدارکتون رو برای من نفرستید؛ فقط توی فرم روی صفحه واردشون کنید.",
        chat_time_up="وقت این گفت‌وگو تموم شد. می‌تونید همین مرحله رو روی صفحه ادامه بدید، یا اگه لازم بود دوباره گفت‌وگو رو باز کنید. روزتون بخیر.",
        chat_goodbye="باشه، گفت‌وگو رو می‌بندم. می‌تونید هر وقت خواستید از همین مرحله ادامه بدید. روزتون بخیر.",
    ),
    "ar": Lines(
        opening="مرحباً بك. {me}، {recording}. أنا هنا لمساعدتك في خطوات التحقق من الهوية على الشاشة. من فضلك لا تقرأ لي أرقام وثائقك، بل اكتبها على الشاشة فقط.",
        me="أنا المساعد الذكي لدى {platform}، ولست شخصاً حقيقياً",
        named="أنا {name}، المساعد الذكي لدى {platform}، ولست شخصاً حقيقياً",
        recorded="وهذه المكالمة تُسجَّل بموافقتك",
        not_recorded="وهذه المكالمة غير مسجَّلة",
        finished="لقد أكملت جميع الخطوات، شكراً لك. سيراجع أحد الموظفين مستنداتك، وستصلك النتيجة من {platform}. مع السلامة.",
        time_up="انتهى وقت هذه المكالمة. يمكنك متابعة الخطوة نفسها على الشاشة، أو الاتصال مرة أخرى عند الحاجة. مع السلامة.",
        goodbye="حسناً، سأنهي المكالمة. يمكنك المتابعة من الخطوة نفسها متى شئت. مع السلامة.",
        declaration="هذه هي الجملة التي ستقرؤها: {text} عندما تكون مستعداً، ابدأ التسجيل واقرأها من الشاشة.",
        again="أنا معك من جديد، المساعد الذكي لدى {platform}.",
        chat_opening="مرحباً بك. {me}. أنا هنا لمساعدتك في خطوات التحقق من الهوية على الشاشة. من فضلك لا ترسل لي أرقام وثائقك، بل اكتبها في النموذج على الشاشة فقط.",
        chat_time_up="انتهى وقت هذه المحادثة. يمكنك متابعة الخطوة نفسها على الشاشة، أو فتح المحادثة مرة أخرى عند الحاجة. مع السلامة.",
        chat_goodbye="حسناً، سأغلق المحادثة. يمكنك المتابعة من الخطوة نفسها متى شئت. مع السلامة.",
    ),
    "en": Lines(
        opening="Hello. {me}, and this call is {recording}. I'm here to help you with the identity steps on your screen. Please don't read me any numbers from your documents. Type them on the screen instead.",
        me="I'm the AI assistant of {platform}. I'm not a real person",
        named="I'm {name}, the AI assistant of {platform}. I'm not a real person",
        recorded="recorded, as you agreed",
        not_recorded="not recorded",
        finished="That was the last step. Thank you. A member of staff will review your documents, and {platform} will tell you the result. Goodbye.",
        time_up="The time for this call is up. You can carry on with the same step on the screen, or call again if you need to. Goodbye.",
        goodbye="All right, I'll end the call. You can carry on from the same step whenever you like. Goodbye.",
        declaration="This is the sentence to read out: {text} When you are ready, start the recording and read it from the screen.",
        again="I'm with you again, the AI assistant of {platform}.",
        chat_opening="Hello. {me}. I'm here to help you with the identity steps on your screen. Please don't send me any numbers from your documents. Type them only into the form on the screen.",
        chat_time_up="The time for this chat is up. You can carry on with the same step on the screen, or open the chat again if you need to. Goodbye.",
        chat_goodbye="All right, I'll close the chat. You can carry on from the same step whenever you like. Goodbye.",
    ),
    "fr": Lines(
        opening="Bonjour. {me}, et cet appel {recording}. Je suis là pour vous aider dans les étapes de vérification d'identité à l'écran. Merci de ne pas me lire les numéros de vos documents : saisissez-les uniquement à l'écran.",
        me="Je suis l'assistant IA de {platform}. Je ne suis pas une vraie personne",
        named="Je suis {name}, l'assistant IA de {platform}. Je ne suis pas une vraie personne",
        recorded="est enregistré, comme vous l'avez accepté",
        not_recorded="n'est pas enregistré",
        finished="C'était la dernière étape, merci. Un membre de l'équipe va examiner vos documents, et {platform} vous communiquera le résultat. Au revoir.",
        time_up="Le temps prévu pour cet appel est écoulé. Vous pouvez poursuivre la même étape à l'écran, ou rappeler si besoin. Au revoir.",
        goodbye="Très bien, je mets fin à l'appel. Vous pourrez reprendre à la même étape quand vous le souhaitez. Au revoir.",
        declaration="Voici la phrase à lire : {text} Quand vous êtes prêt, lancez l'enregistrement et lisez-la à l'écran.",
        again="Me revoici, l'assistant IA de {platform}.",
        chat_opening="Bonjour. {me}. Je suis là pour vous aider dans les étapes de vérification d'identité à l'écran. Merci de ne pas m'envoyer les numéros de vos documents : saisissez-les uniquement dans le formulaire à l'écran.",
        chat_time_up="Le temps prévu pour cette conversation est écoulé. Vous pouvez poursuivre la même étape à l'écran, ou rouvrir la conversation si besoin. Au revoir.",
        chat_goodbye="Très bien, je ferme la conversation. Vous pourrez reprendre à la même étape quand vous le souhaitez. Au revoir.",
    ),
}


def short(language: str) -> str:
    """"fa-IR" and "fa" are one language here."""
    found = language.lower().split("-")[0]
    return found if found in LINES else "en"


# ---- On its way to the model

_DIGIT_WORDS = (
    "صفر یک یه دو سه چهار چار پنج شش شیش هفت هشت نه "
    "واحد اثنان اثنين ثلاثة ثلاث أربعة أربع خمسة خمس ستة ست سبعة سبع ثمانية ثماني تسعة تسع "
    "zero oh one two three four five six seven eight nine "
    "zéro un deux trois quatre cinq sept huit neuf"
).split()
_ONE = rf"(?:\d|\b(?:{'|'.join(sorted(_DIGIT_WORDS, key=len, reverse=True))})\b)"
_NUMBER = re.compile(rf"{_ONE}(?:[\s\-–./،,]*{_ONE}){{5,}}", re.IGNORECASE)


def without_numbers(text: str, mark: str = "[number removed]") -> str:
    """Six digits or more, written or spoken one by one: a document, card or phone number, or a date of birth."""
    return _NUMBER.sub(mark, text)


def for_model(chat: llm.ChatContext) -> llm.ChatContext:
    """The conversation as the language model may see it. The original is left alone."""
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
