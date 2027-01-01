import unicodedata
import re
import nltk

from nltk.corpus import stopwords
from nltk.tokenize import word_tokenize
from nltk.stem import WordNetLemmatizer
from nltk import pos_tag


# English NLP resources
STOP_WORDS = set(stopwords.words("english"))

IMPORTANT_WORDS = {"not", "no", "never"}
CUSTOM_STOPWORDS = {"also"}

STOP_WORDS.update(CUSTOM_STOPWORDS)
STOP_WORDS.difference_update(IMPORTANT_WORDS)

lemmatizer = WordNetLemmatizer()


def expand_contractions(text):

    contractions = {
        "I'm": "I am",
        "you're": "you are",
        "we're": "we are",
        "they're": "they are",
        "it's": "it is",
        "he's": "he is",
        "she's": "she is",
        "that's": "that is",
        "what's": "what is",
        "where's": "where is",
        "who's": "who is",
        "I've": "I have",
        "we've": "we have",
        "they've": "they have",
        "you've": "you have",
        "I'll": "I will",
        "you'll": "you will",
        "we'll": "we will",
        "they'll": "they will",
        "can't": "cannot",
        "won't": "will not",
        "don't": "do not",
        "doesn't": "does not",
        "didn't": "did not",
        "isn't": "is not",
        "aren't": "are not",
        "wasn't": "was not",
        "weren't": "were not",
        "hasn't": "has not",
        "haven't": "have not",
        "hadn't": "had not",
        "wouldn't": "would not",
        "shouldn't": "should not",
        "couldn't": "could not"
    }

    for contraction, expanded in contractions.items():

        text = re.sub(
            re.escape(contraction),
            expanded,
            text,
            flags=re.IGNORECASE
        )

    return text

def clean_text(text, language="English"):

    if language == "English":
        text = expand_contractions(text)
        text = text.lower()

    # Preserve Unicode letters, vowel marks and numbers
    cleaned_characters = []

    for character in text:

        category = unicodedata.category(character)

        if (
            category.startswith("L")
            or category.startswith("M")
            or category.startswith("N")
            or character.isspace()
        ):
            cleaned_characters.append(character)

        else:
            cleaned_characters.append(" ")

    text = "".join(cleaned_characters)

    text = re.sub(r"\s+", " ", text).strip()

    return text


def tokenize_text(text, language="English"):

    if language == "English":
        return word_tokenize(text)

    # Fallback whitespace tokenization
    return text.split()


def remove_stopwords(tokens, language="English"):

    if language != "English":
        return tokens

    important_words = [
        word for word in tokens
        if word.lower() not in STOP_WORDS
    ]

    return important_words


def get_wordnet_pos(tag):

    if tag.startswith("J"):
        return "a"

    elif tag.startswith("V"):
        return "v"

    elif tag.startswith("N"):
        return "n"

    elif tag.startswith("R"):
        return "r"

    else:
        return "n"


def lemmatize_words(tokens):

    tagged_words = pos_tag(tokens)

    lemmatized_words = []

    for word, tag in tagged_words:

        wordnet_pos = get_wordnet_pos(tag)

        base_word = lemmatizer.lemmatize(
            word,
            pos=wordnet_pos
        )

        lemmatized_words.append(base_word)

    return lemmatized_words


def process_speech(text, language="English"):

    cleaned_text = clean_text(text, language)

    tokens = tokenize_text(cleaned_text, language)

    important_words = remove_stopwords(tokens, language)

    if language == "English":

        lemmatized_words = lemmatize_words(important_words)

    else:

        # Do not apply English lemmatization
        lemmatized_words = important_words.copy()

    return {
        "original_text": text,
        "cleaned_text": cleaned_text,
        "tokens": tokens,
        "important_words": important_words,
        "lemmatized_words": lemmatized_words
    }