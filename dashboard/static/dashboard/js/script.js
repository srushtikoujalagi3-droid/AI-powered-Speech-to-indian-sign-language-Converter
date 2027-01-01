
document.addEventListener("DOMContentLoaded", function () {

    // ELEMENTS
    const startButton = document.getElementById("startButton");
    const stopButton = document.getElementById("stopButton");
    const clearButton = document.getElementById("clearButton");

    const languageSelect = document.getElementById("languageSelect");
    const speechOutput = document.getElementById("speechOutput");
    const speechStatus = document.getElementById("speechStatus");
    const recognitionBadge = document.getElementById("recognitionBadge");

    const wordCount = document.getElementById("wordCount");
    const speechTimer = document.getElementById("speechTimer");

    const currentSign = document.getElementById("currentSign");
    const currentSignImage = document.getElementById("currentSignImage");
    const avatarFallback = document.getElementById("avatarFallback");
    const fallbackMessage = document.getElementById("fallbackMessage");

    const manualTextInput = document.getElementById("manualTextInput");
    const convertTextButton = document.getElementById("convertTextButton");

    const signWord = document.getElementById("signWord");
    const signMeaning = document.getElementById("signMeaning");
    const signStatus = document.getElementById("signStatus");
    const signPosition = document.getElementById("signPosition");

    const avatarSelect = document.getElementById("avatarSelect");
    const converterPanel = document.getElementById("speechConverterPanel");

    const saveURL = converterPanel
        ? converterPanel.dataset.saveUrl
        : "";

    const searchURL = converterPanel
        ? converterPanel.dataset.searchUrl
        : "";


    // SPEECH RECOGNITION
    const SpeechRecognition =
        window.SpeechRecognition ||
        window.webkitSpeechRecognition;

    let recognition = null;
    let finalTranscript = "";
    let startTime = null;
    let timerInterval = null;
    let isListening = false;
    let saveInProgress = false;
    let currentVideoWord = "";

    let isPlayingSignSequence = false;
    let signSequenceId = 0;


    const languageCodes = {
        English: "en-IN"
    };


    if (!SpeechRecognition) {

        speechStatus.textContent =
            "Use Google Chrome or Microsoft Edge for speech recognition.";

        startButton.disabled = true;

    } else {

        recognition = new SpeechRecognition();

        recognition.continuous = true;
        recognition.interimResults = true;


        // START LISTENING
        startButton.addEventListener("click", function () {

            if (isListening) return;

            // Stop previous video sequence.
            signSequenceId++;

            isPlayingSignSequence = false;

            currentVideoWord = "";

            currentSign.pause();

            currentSign.removeAttribute("src");

            currentSign.load();

            currentSign.style.display = "none";

            if (currentSignImage) {
                currentSignImage.removeAttribute("src");
                currentSignImage.style.display = "none";
            }

            avatarFallback.style.display = "block";

            fallbackMessage.textContent =
                "Listening for speech...";


            finalTranscript = "";

            startTime = Date.now();

            const selectedLanguage =
                languageSelect && languageSelect.value === "English"
                    ? "English"
                    : "English";

            recognition.lang =
                languageCodes[selectedLanguage] || "en-IN";


            try {

                recognition.start();

                isListening = true;

                startButton.disabled = true;

                stopButton.disabled = false;

                speechStatus.textContent = "Listening...";

                recognitionBadge.textContent = "● Listening";

                timerInterval = setInterval(updateTimer, 1000);

            } catch (error) {

                speechStatus.textContent =
                    "Could not start. Please try again.";

                console.error("Start error:", error);
            }
        });


        // RECOGNIZED SPEECH
        recognition.onresult = function (event) {

            let interimTranscript = "";

            for (
                let i = event.resultIndex;
                i < event.results.length;
                i++
            ) {

                const transcript =
                    event.results[i][0].transcript;

                if (event.results[i].isFinal) {

                    finalTranscript += transcript + " ";

                } else {

                    interimTranscript += transcript;
                }
            }


            const completeText =
                (finalTranscript + interimTranscript).trim();


            speechOutput.textContent =
                completeText || "Listening...";

            updateWordCount(completeText);


            // IMPORTANT:
            // Do not play individual videos while listening.
            // All videos will play after conversion is completed.

        };


        // ERRORS
        recognition.onerror = function (event) {

            speechStatus.textContent =
                "Recognition error: " + event.error;

            recognitionBadge.textContent = "● Error";

            console.error("Speech error:", event.error);
        };


        // STOPPED
        recognition.onend = async function () {

            isListening = false;

            startButton.disabled = false;

            stopButton.disabled = true;

            recognitionBadge.textContent = "● Ready";


            if (timerInterval) {

                clearInterval(timerInterval);

                timerInterval = null;
            }


            const text = finalTranscript.trim();


            if (text) {

                speechStatus.textContent = "Saving conversion...";

                await saveConversion(text);

            } else {

                speechStatus.textContent =
                    "No speech was recognized.";
            }
        };


        // STOP BUTTON
        stopButton.addEventListener("click", function () {

            if (recognition && isListening) {

                recognition.stop();
            }
        });
    }



    // SAVE CONVERSION TO DATABASE
    async function saveConversion(text) {

        if (!text || !saveURL || saveInProgress) {
            return;
        }

        saveInProgress = true;


        try {

            const csrfToken = getCookie("csrftoken");


            const formData = new URLSearchParams();

            formData.append("recognized_speech", text);

            formData.append("language", "English");


            const response = await fetch(saveURL, {

                method: "POST",

                headers: {
                    "Content-Type": "application/x-www-form-urlencoded",
                    "X-CSRFToken": csrfToken
                },

                body: formData.toString(),

                credentials: "same-origin"
            });


            const result = await response.json();


            if (!response.ok || !result.success) {

                throw new Error(
                    result.message || "Unable to save conversion."
                );
            }


            // UPDATE CONVERSION COUNT & HISTORY UI
            updateHistoryUI(result.history_item, result.total_conversions);


            speechStatus.textContent =
                "Conversion saved successfully.";


            // PLAY VIDEOS IN THE ORDER RETURNED BY DJANGO
            await playSignSequence(

                Array.isArray(result.signs)
                    ? result.signs
                    : [],

                Array.isArray(result.missing_words)
                    ? result.missing_words
                    : []
            );


        } catch (error) {

            speechStatus.textContent =
                "Could not save conversion. Check the server.";

            console.error("Save error:", error);

        } finally {

            saveInProgress = false;
        }
    }



    // PLAY AVAILABLE SIGN VIDEOS / IMAGES ONE AFTER ANOTHER
    async function playSignSequence(signs, missingWords) {

        const sequenceId = ++signSequenceId;

        isPlayingSignSequence = true;

        currentVideoWord = "__sequence_" + sequenceId;

        currentSign.pause();
        if (currentSignImage) {
            currentSignImage.style.display = "none";
        }


        // CHECK WHETHER SIGNS ARE AVAILABLE
        if (!signs.length) {

            currentSign.style.display = "none";
            if (currentSignImage) {
                currentSignImage.style.display = "none";
            }

            avatarFallback.style.display = "block";

            signWord.textContent = "Sign not available";

            signMeaning.textContent = missingWords.length
                ? "Sign not available for: " + missingWords.join(", ")
                : "No sign media are available for this speech.";

            signStatus.textContent = "Sign not available";

            signPosition.textContent = "0 sign(s) displayed.";

            isPlayingSignSequence = false;

            return;
        }


        let playedCount = 0;


        // PLAY VIDEOS OR IMAGES IN DATABASE ORDER
        for (let i = 0; i < signs.length; i++) {

            if (sequenceId !== signSequenceId) {
                return;
            }


            const sign = signs[i];
            const hasVideo = Boolean(sign.video_url);
            const hasImage = Boolean(sign.image_url);

            if (!hasVideo && !hasImage) {

                console.warn(
                    "No media URL for sign:",
                    sign.word
                );

                continue;
            }


            signWord.textContent =
                sign.word || "ISL Sign";

            signMeaning.textContent =
                sign.meaning || "";

            signPosition.textContent =
                "Sign " + (i + 1) + " of " + signs.length;

            signStatus.textContent = hasVideo
                ? "Loading sign video..."
                : "Loading sign illustration...";


            currentSign.pause();

            currentSign.style.display = "none";
            if (currentSignImage) {
                currentSignImage.style.display = "none";
            }

            avatarFallback.style.display = "block";

            fallbackMessage.textContent =
                "Loading sign for " + sign.word + "...";


            try {

                if (hasVideo) {
                    // WAIT UNTIL THE CURRENT VIDEO LOADS
                    await new Promise((resolve, reject) => {

                        currentSign.onloadeddata = function () {

                            resolve();
                        };


                        currentSign.onerror = function () {

                            reject(
                                new Error(
                                    "Unable to load video for " + sign.word
                                )
                            );
                        };


                        // LOAD CURRENT VIDEO
                        currentSign.src = sign.video_url;

                        currentSign.load();
                    });


                    if (sequenceId !== signSequenceId) {
                        return;
                    }


                    // DISPLAY VIDEO
                    avatarFallback.style.display = "none";

                    currentSign.style.display = "block";


                    signStatus.textContent =
                        "Playing sign " + (i + 1) +
                        " of " + signs.length;


                    // WAIT UNTIL VIDEO FINISHES
                    const videoFinished = new Promise((resolve) => {

                        currentSign.addEventListener(
                            "ended",
                            resolve,
                            { once: true }
                        );

                        currentSign.addEventListener(
                            "error",
                            resolve,
                            { once: true }
                        );
                    });


                    await currentSign.play();

                    await videoFinished;
                } else if (hasImage && currentSignImage) {
                    await new Promise((resolve, reject) => {
                        currentSignImage.onload = resolve;
                        currentSignImage.onerror = function () {
                            reject(new Error("Unable to load image for " + sign.word));
                        };
                        currentSignImage.src = sign.image_url;
                    });

                    if (sequenceId !== signSequenceId) {
                        return;
                    }

                    avatarFallback.style.display = "none";
                    currentSignImage.style.display = "block";
                    signStatus.textContent =
                        "Showing sign " + (i + 1) + " of " + signs.length;

                    await new Promise((resolve) => setTimeout(resolve, 1800));
                }


                if (sequenceId !== signSequenceId) {
                    return;
                }


                playedCount++;


                console.log(
                    "Finished playing:",
                    sign.word
                );


            } catch (error) {

                console.error(
                    "Sign media error:",
                    error
                );


                if (sequenceId !== signSequenceId) {
                    return;
                }


                signStatus.textContent =
                    "Could not display " + sign.word +
                    ". Skipping...";
            }
        }


        // SEQUENCE COMPLETED
        if (sequenceId === signSequenceId) {

            currentSign.pause();

            signStatus.textContent =
                "Finished displaying available signs.";

            signPosition.textContent =
                playedCount + " of " + signs.length +
                " sign(s) displayed.";


            if (missingWords.length) {

                signMeaning.textContent =
                    "Sign not available for: " +
                    missingWords.join(", ");
            }


            isPlayingSignSequence = false;

            console.log("Sign sequence completed.");
        }
    }



    // GET CSRF TOKEN (META TAG FIRST, THEN COOKIE FALLBACK)
    function getCookie(name) {

        if (name === "csrftoken") {
            const meta = document.querySelector('meta[name="csrf-token"]');
            if (meta && meta.content) {
                return meta.content;
            }
        }

        const cookies = document.cookie.split(";");


        for (let cookie of cookies) {

            cookie = cookie.trim();


            if (cookie.startsWith(name + "=")) {

                return decodeURIComponent(
                    cookie.substring(name.length + 1)
                );
            }
        }


        return "";
    }

    function setHistoryCounts(total) {
        const countElement = document.getElementById("conversionCount");
        const historyTotal = document.getElementById("historyTotalCount");
        const historyBadge = document.getElementById("historyBadgeCount");
        if (countElement) countElement.textContent = total;
        if (historyTotal) historyTotal.textContent = total;
        if (historyBadge) historyBadge.textContent = total + " Conversions";
    }

    function renumberHistoryRows() {
        const tbody = document.getElementById("historyTableBody");
        if (!tbody) return;
        const rows = tbody.querySelectorAll("tr");
        rows.forEach(function (tr, idx) {
            if (tr.cells[0]) tr.cells[0].textContent = String(idx + 1);
        });
        const wrapper = document.getElementById("historyTableWrapper");
        const emptyState = document.getElementById("historyEmptyState");
        if (wrapper && emptyState) {
            wrapper.style.display = rows.length ? "block" : "none";
            emptyState.style.display = rows.length ? "none" : "block";
        }
    }

    function updateHistoryUI(historyItem, totalConversions) {
        if (typeof totalConversions === "number") {
            setHistoryCounts(totalConversions);
        } else {
            const countElement = document.getElementById("conversionCount");
            if (countElement) {
                setHistoryCounts(Number(countElement.textContent || 0) + 1);
            }
        }

        if (!historyItem) return;

        // Prepend to History table
        const tbody = document.getElementById("historyTableBody");
        if (tbody) {
            const tr = document.createElement("tr");
            tr.dataset.historyId = historyItem.id;

            const tdIdx = document.createElement("td");
            tdIdx.textContent = "1";

            const tdDate = document.createElement("td");
            tdDate.textContent = historyItem.created_at || "";

            const tdSpeech = document.createElement("td");
            tdSpeech.textContent = historyItem.recognized_speech || "";

            const tdLang = document.createElement("td");
            tdLang.textContent = historyItem.language || "";

            const tdResult = document.createElement("td");
            tdResult.textContent = historyItem.converted_result || "Not recorded";

            const tdAction = document.createElement("td");
            const delBtn = document.createElement("button");
            delBtn.type = "button";
            delBtn.className = "btn btn-danger delete-history-btn";
            delBtn.style.padding = "6px 10px";
            delBtn.style.fontSize = "11px";
            delBtn.textContent = "Delete";
            delBtn.dataset.deleteUrl = "/dashboard/history/" + historyItem.id + "/delete/";
            tdAction.appendChild(delBtn);

            tr.appendChild(tdIdx);
            tr.appendChild(tdDate);
            tr.appendChild(tdSpeech);
            tr.appendChild(tdLang);
            tr.appendChild(tdResult);
            tr.appendChild(tdAction);

            tbody.insertBefore(tr, tbody.firstChild);
            renumberHistoryRows();
        }

        // Prepend to Recent Conversions on Overview
        const recent = document.getElementById("recentConversions");
        if (recent) {
            const empty = recent.querySelector(".empty-state");
            if (empty) empty.remove();

            const itemDiv = document.createElement("div");
            itemDiv.className = "history-table";
            itemDiv.style.padding = "12px 0";

            const strong = document.createElement("strong");
            strong.textContent = historyItem.recognized_speech || "";

            const span = document.createElement("span");
            span.style.color = "#79718C";
            span.style.fontSize = "11px";
            span.textContent = " — " + (historyItem.language || "") + " · " + (historyItem.created_at || "");

            itemDiv.appendChild(strong);
            itemDiv.appendChild(span);
            recent.insertBefore(itemDiv, recent.firstChild);

            while (recent.children.length > 5) {
                recent.removeChild(recent.lastChild);
            }
        }
    }

    const historyTableBody = document.getElementById("historyTableBody");
    if (historyTableBody) {
        historyTableBody.addEventListener("click", async function (event) {
            const btn = event.target.closest(".delete-history-btn");
            if (!btn) return;
            const deleteUrl = btn.dataset.deleteUrl;
            if (!deleteUrl) return;

            btn.disabled = true;
            try {
                const resp = await fetch(deleteUrl, {
                    method: "POST",
                    headers: { "X-CSRFToken": getCookie("csrftoken") },
                    credentials: "same-origin",
                });
                const data = await resp.json();
                if (resp.ok && data.success) {
                    const row = btn.closest("tr");
                    if (row) row.remove();
                    renumberHistoryRows();
                    if (typeof data.total_conversions === "number") {
                        setHistoryCounts(data.total_conversions);
                    }
                } else {
                    alert(data.error || "Unable to delete history entry.");
                    btn.disabled = false;
                }
            } catch (err) {
                alert("Error deleting history entry.");
                btn.disabled = false;
            }
        });
    }



    // CLEAR
    clearButton.addEventListener("click", function () {

        if (recognition && isListening) {

            recognition.abort();
        }


        isListening = false;

        finalTranscript = "";

        currentVideoWord = "";


        // STOP PREVIOUS VIDEO SEQUENCE
        isPlayingSignSequence = false;

        signSequenceId++;


        speechOutput.textContent =
            "Your recognized speech will appear here...";

        wordCount.textContent = "0";

        speechTimer.textContent = "00:00";


        signWord.textContent = "Waiting...";

        signMeaning.textContent =
            "Speak a word to search for its sign.";

        signStatus.textContent = "Waiting for speech";

        signPosition.textContent = "";


        currentSign.pause();

        currentSign.removeAttribute("src");

        currentSign.load();

        currentSign.style.display = "none";

        if (currentSignImage) {
            currentSignImage.removeAttribute("src");
            currentSignImage.style.display = "none";
        }


        avatarFallback.style.display = "block";

        fallbackMessage.textContent =
            "Speak a word to display its sign.";


        speechStatus.textContent = "Ready to listen";


        startButton.disabled = false;

        stopButton.disabled = true;


        if (timerInterval) {

            clearInterval(timerInterval);

            timerInterval = null;
        }
    });



    // WORD COUNT
    function updateWordCount(text) {

        const words = text.trim()
            ? text.trim().split(/\s+/)
            : [];

        wordCount.textContent = words.length;
    }



    // TIMER
    function updateTimer() {

        if (!startTime) return;


        const seconds = Math.floor(
            (Date.now() - startTime) / 1000
        );

        const minutes = Math.floor(seconds / 60);

        const remainingSeconds = seconds % 60;


        speechTimer.textContent =
            String(minutes).padStart(2, "0") +
            ":" +
            String(remainingSeconds).padStart(2, "0");
    }



    // SIGN VIDEO LOOKUP
    // Kept available for individual sign searches.
    // Not called during live speech recognition.
    function displaySigns(text) {

        if (isPlayingSignSequence) return;


        const words = text.toLowerCase()
            .replace(/[.,!?;:]/g, "")
            .split(/\s+/)
            .filter(Boolean);


        if (!words.length) return;


        const word = words[words.length - 1];


        signWord.textContent =
            word.charAt(0).toUpperCase() + word.slice(1);

        signMeaning.textContent =
            "Searching database for sign video...";


        playSignVideo(word);
    }



    // PLAY INDIVIDUAL VIDEO OR IMAGE FROM DJANGO DATABASE
    async function playSignVideo(word) {

        currentVideoWord = word;

        currentSign.pause();

        currentSign.style.display = "none";
        if (currentSignImage) {
            currentSignImage.style.display = "none";
        }

        avatarFallback.style.display = "block";


        fallbackMessage.textContent =
            "Searching for " + word + "...";

        signStatus.textContent = "Searching database";

        signMeaning.textContent =
            "Searching for sign media...";


        try {

            if (!searchURL) {

                throw new Error("Sign search URL is missing.");
            }


            const response = await fetch(

                searchURL + "?word=" + encodeURIComponent(word) +
                "&language=" + encodeURIComponent("English"),

                {
                    method: "GET",
                    credentials: "same-origin"
                }
            );


            const result = await response.json();


            if (!response.ok || !result.success) {

                if (currentVideoWord !== word) return;


                currentSign.style.display = "none";
                if (currentSignImage) {
                    currentSignImage.style.display = "none";
                }

                avatarFallback.style.display = "block";


                const unavailableMsg = result.message || ("Sign not available for: " + word);

                signWord.textContent = word;

                fallbackMessage.textContent = unavailableMsg;

                signMeaning.textContent = unavailableMsg;

                signStatus.textContent = "Sign not available";

                signPosition.textContent = "0 sign(s) displayed.";

                return;
            }


            if (currentVideoWord !== word) return;


            signWord.textContent = result.word;

            signMeaning.textContent = result.meaning;


            if (result.video_url) {
                currentSign.onloadeddata = function () {

                    if (currentVideoWord !== word) return;


                    avatarFallback.style.display = "none";

                    currentSign.style.display = "block";

                    signStatus.textContent = "Sign video loaded";


                    currentSign.play().catch(function () {

                        signStatus.textContent =
                            "Video loaded. Press play to view.";
                    });
                };


                currentSign.onerror = function () {

                    if (currentVideoWord !== word) return;


                    currentSign.style.display = "none";

                    avatarFallback.style.display = "block";


                    fallbackMessage.textContent =
                        "Unable to load video for " + word + ".";

                    signStatus.textContent = "Video loading failed";
                };


                currentSign.src = result.video_url;

                currentSign.load();
            } else if (result.image_url && currentSignImage) {
                currentSignImage.onload = function () {
                    if (currentVideoWord !== word) return;
                    avatarFallback.style.display = "none";
                    currentSignImage.style.display = "block";
                    signStatus.textContent = "Sign illustration loaded";
                };

                currentSignImage.onerror = function () {
                    if (currentVideoWord !== word) return;
                    currentSignImage.style.display = "none";
                    avatarFallback.style.display = "block";
                    fallbackMessage.textContent =
                        "Unable to load image for " + word + ".";
                    signStatus.textContent = "Image loading failed";
                };

                currentSignImage.src = result.image_url;
            }


        } catch (error) {

            console.error("Sign search error:", error);


            if (currentVideoWord !== word) return;


            signStatus.textContent =
                "Database connection error";

            fallbackMessage.textContent =
                "Unable to search for the sign media.";
        }
    }


    // MANUAL TEXT-TO-ISL INPUT
    async function convertManualText() {
        if (!manualTextInput) return;
        const text = manualTextInput.value.trim();
        if (!text) return;

        signSequenceId++;
        isPlayingSignSequence = false;
        speechOutput.textContent = text;
        updateWordCount(text);
        speechStatus.textContent = "Converting text to ISL...";
        await saveConversion(text);
    }

    if (convertTextButton && manualTextInput) {
        convertTextButton.addEventListener("click", convertManualText);
        manualTextInput.addEventListener("keydown", function (event) {
            if (event.key === "Enter") {
                event.preventDefault();
                convertManualText();
            }
        });
    }


    // CLICKABLE SIGN PREVIEW CHIPS (delegated so dynamically added favorite/learned chips work too)
    document.addEventListener("click", function (event) {
        const btn = event.target.closest(".quick-sign-preview");
        if (!btn) return;
        const word = btn.dataset.word;
        if (!word) return;

        document.querySelectorAll(".app-section").forEach(function (section) {
            section.classList.remove("active");
        });
        const overviewSection = document.getElementById("overview");
        if (overviewSection) overviewSection.classList.add("active");

        document.querySelectorAll(".nav-link").forEach(function (nav) {
            nav.classList.remove("active");
        });
        document.querySelectorAll('.nav-link[data-section="overview"]').forEach(function (nav) {
            nav.classList.add("active");
        });

        signSequenceId++;
        isPlayingSignSequence = false;
        signPosition.textContent = "";
        playSignVideo(word);
    });

    // FAVORITE & MARK LEARNED BUTTONS (USER-SCOPED DB)
    const favoriteSignButton = document.getElementById("favoriteSignButton");
    const learnSignButton = document.getElementById("learnSignButton");

    if (favoriteSignButton && converterPanel) {
        favoriteSignButton.addEventListener("click", async function () {
            const word = (signWord && signWord.textContent ? signWord.textContent : "").trim();
            if (!word || word === "Waiting..." || word === "No signs available") {
                alert("Display a sign first before saving it to favorites.");
                return;
            }
            const favUrl = converterPanel.dataset.favoriteUrl;
            if (!favUrl) return;

            try {
                const resp = await fetch(favUrl, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "X-CSRFToken": getCookie("csrftoken"),
                    },
                    credentials: "same-origin",
                    body: JSON.stringify({ word: word }),
                });
                const data = await resp.json();
                if (resp.ok && data.success) {
                    const favCountEl = document.getElementById("favoritesCount");
                    const favSecCount = document.getElementById("favoritesSectionCount");
                    if (favCountEl) favCountEl.textContent = data.favorites_count;
                    if (favSecCount) favSecCount.textContent = data.favorites_count;

                    const favList = document.getElementById("favoriteSignsList");
                    const favEmpty = document.getElementById("favoritesEmptyState");
                    if (favList) {
                        const existing = favList.querySelector('.favorite-sign-card[data-word="' + CSS.escape(data.word) + '"]');
                        if (data.favorited && !existing && data.sign) {
                            if (favEmpty) favEmpty.style.display = "none";
                            const card = buildFavoriteCardElement(data.favorite_id, data.sign);
                            favList.insertBefore(card, favList.firstChild);
                        } else if (!data.favorited && existing) {
                            existing.remove();
                            if (favEmpty) favEmpty.style.display = data.favorites_count === 0 ? "block" : "none";
                        }
                    }
                    signStatus.textContent = data.favorited
                        ? "Saved '" + data.word + "' to your favorites."
                        : "Removed '" + data.word + "' from favorites.";
                } else {
                    alert(data.error || "Could not update favorites.");
                }
            } catch (err) {
                alert("Error updating favorites.");
            }
        });
    }

    if (learnSignButton && converterPanel) {
        learnSignButton.addEventListener("click", async function () {
            const word = (signWord && signWord.textContent ? signWord.textContent : "").trim();
            if (!word || word === "Waiting..." || word === "No signs available") {
                document.querySelector('.nav-link[data-section="learning"]')?.click();
                return;
            }
            const learnUrl = converterPanel.dataset.learnUrl;
            if (!learnUrl) return;

            try {
                const resp = await fetch(learnUrl, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "X-CSRFToken": getCookie("csrftoken"),
                    },
                    credentials: "same-origin",
                    body: JSON.stringify({ word: word }),
                });
                const data = await resp.json();
                if (resp.ok && data.success) {
                    if (typeof syncLearningProgressUI === "function") {
                        syncLearningProgressUI(data);
                    }
                    signStatus.textContent = "Marked '" + data.word + "' as learned!";
                } else {
                    alert(data.error || "Could not update learning progress.");
                }
            } catch (err) {
                alert("Error updating learning progress.");
            }
        });
    }



    // SETTINGS LANGUAGE
    const settingsLanguage =
        document.getElementById("settingsLanguage");

    const applySettingsLanguage =
        document.getElementById("applySettingsLanguage");


    if (applySettingsLanguage && settingsLanguage) {

        applySettingsLanguage.addEventListener("click", function () {

            const chosenLanguage =
                settingsLanguage.value === "English" ? "English" : "English";

            if (languageSelect) {
                languageSelect.value = chosenLanguage;
            }

            alert(
                "Speech language is set to " +
                chosenLanguage
            );
        });
    }



    // NAVIGATION
    document.querySelectorAll("[data-section]")
        .forEach(function (link) {

            link.addEventListener("click", function (event) {

                event.preventDefault();


                const sectionName =
                    link.getAttribute("data-section");


                document.querySelectorAll(".app-section")
                    .forEach(function (section) {

                        section.classList.remove("active");
                    });


                const selectedSection =
                    document.getElementById(sectionName);


                if (selectedSection) {

                    selectedSection.classList.add("active");
                }


                document.querySelectorAll(".nav-link")
                    .forEach(function (nav) {

                        nav.classList.remove("active");
                    });


                document.querySelectorAll(
                    '.nav-link[data-section="' +
                    sectionName + '"]'
                ).forEach(function (nav) {

                    nav.classList.add("active");
                });
            });
        });



    // ISL TO TEXT & SPEECH (SIGN-SPEAK INTEGRATION)
    const reverseSection = document.getElementById("reverse");
    const cameraStatus = document.getElementById("cameraStatus");
    const mlStatusBadge = document.getElementById("mlStatusBadge");
    const islStartCameraBtn = document.getElementById("islStartCameraBtn");
    const islPauseCameraBtn = document.getElementById("islPauseCameraBtn");
    const islUndoSignBtn = document.getElementById("islUndoSignBtn");
    const islConfidenceThreshold = document.getElementById("islConfidenceThreshold");
    const islConfidenceThresholdValue = document.getElementById("islConfidenceThresholdValue");
    const islFullscreenBtn = document.getElementById("islFullscreenBtn");
    const islCameraStage = document.getElementById("islCameraStage");
    const islRecognitionStatusBadge = document.getElementById("islRecognitionStatusBadge");
    let islRecognitionPaused = false;

    function setRecognitionStatus(state, label) {
        if (!islRecognitionStatusBadge) return;
        islRecognitionStatusBadge.className = "isl-rec-badge " + state;
        islRecognitionStatusBadge.textContent = label;
    }

    function updateUndoAndFeedbackButtons() {
        if (islUndoSignBtn) {
            islUndoSignBtn.disabled = islTranslationHistory.length === 0;
        }
    }
    const islStopCameraBtn = document.getElementById("islStopCameraBtn");
    const islClearBtn = document.getElementById("islClearBtn");
    const islCameraPreview = document.getElementById("islCameraPreview");
    const islSkeletonCanvas = document.getElementById("islSkeletonCanvas");
    const islVideoFeed = document.getElementById("islVideoFeed");
    const islCameraPlaceholder = document.getElementById("islCameraPlaceholder");
    const islCurrentSign = document.getElementById("islCurrentSign");
    const islConfidence = document.getElementById("islConfidence");
    const islLiveTranslation = document.getElementById("islLiveTranslation");
    const islTtsToggle = document.getElementById("islTtsToggle");
    const islSpeakAllBtn = document.getElementById("islSpeakAllBtn");
    const islSaveLiveBtn = document.getElementById("islSaveLiveBtn");
    const islSpeakingBadge = document.getElementById("islSpeakingBadge");

    const islDropZone = document.getElementById("islDropZone");
    const islVideoInput = document.getElementById("islVideoInput");
    const islUploadStatus = document.getElementById("islUploadStatus");
    const islUploadResult = document.getElementById("islUploadResult");
    const islUploadFrames = document.getElementById("islUploadFrames");
    const islSpeakUploadBtn = document.getElementById("islSpeakUploadBtn");
    const islDownloadResultBtn = document.getElementById("islDownloadResultBtn");

    let islCameraActive = false;
    let islLocalStream = null;
    let islCaptureInterval = null;
    let islBackendPolling = null;
    let islTranslationHistory = [];
    let islLastValidSign = null;
    let islLastValidConfidence = 0;
    let islLastValidTimestamp = 0;
    let islCurrentUploadResult = null;
    let islIsSendingFrame = false;

    // Offscreen canvas for frame capture
    const offscreenCanvas = document.createElement("canvas");
    offscreenCanvas.width = 320;
    offscreenCanvas.height = 240;
    const offscreenCtx = offscreenCanvas.getContext("2d", { willReadFrequently: true });

    function speakInBrowser(text) {
        if (!text || !("speechSynthesis" in window)) return;
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.rate = 0.95;
        if (islSpeakingBadge) {
            islSpeakingBadge.style.display = "inline";
            utterance.onend = function () {
                islSpeakingBadge.style.display = "none";
            };
            utterance.onerror = function () {
                islSpeakingBadge.style.display = "none";
            };
        }
        window.speechSynthesis.speak(utterance);
    }

    // MediaPipe Hand landmark connections (21 joints)
    const HAND_CONNECTIONS = [
        [0, 1], [1, 2], [2, 3], [3, 4],       // thumb
        [0, 5], [5, 6], [6, 7], [7, 8],       // index
        [5, 9], [9, 10], [10, 11], [11, 12],  // middle
        [9, 13], [13, 14], [14, 15], [15, 16], // ring
        [13, 17], [17, 18], [18, 19], [19, 20], // pinky
        [0, 17]                               // palm
    ];

    function drawSkeleton(landmarksList) {
        if (!islSkeletonCanvas) return;
        const ctx = islSkeletonCanvas.getContext("2d");
        const w = islSkeletonCanvas.width;
        const h = islSkeletonCanvas.height;
        ctx.clearRect(0, 0, w, h);

        if (!landmarksList || !landmarksList.length) return;

        landmarksList.forEach(function (hand) {
            ctx.strokeStyle = "#429B7A";
            ctx.lineWidth = 3;

            HAND_CONNECTIONS.forEach(function (pair) {
                const p1 = hand[pair[0]];
                const p2 = hand[pair[1]];
                if (p1 && p2) {
                    ctx.beginPath();
                    ctx.moveTo(p1.x * w, p1.y * h);
                    ctx.lineTo(p2.x * w, p2.y * h);
                    ctx.stroke();
                }
            });

            ctx.fillStyle = "#FF7043";
            hand.forEach(function (pt) {
                ctx.beginPath();
                ctx.arc(pt.x * w, pt.y * h, 4, 0, 2 * Math.PI);
                ctx.fill();
            });
        });
    }

    // TAB SWITCHING (Live vs Upload)
    document.querySelectorAll("[data-isl-tab]").forEach(function (tabBtn) {
        tabBtn.addEventListener("click", function (e) {
            e.preventDefault();
            const target = tabBtn.dataset.islTab;
            document.querySelectorAll("[data-isl-tab]").forEach(function (b) {
                b.classList.remove("active");
            });
            tabBtn.classList.add("active");

            const livePanel = document.getElementById("islTabLive");
            const uploadPanel = document.getElementById("islTabUpload");
            if (livePanel && uploadPanel) {
                livePanel.classList.toggle("active", target === "live");
                uploadPanel.classList.toggle("active", target === "upload");
            }
        });
    });

    async function checkMlHealth() {
        if (!reverseSection || !mlStatusBadge) return;
        const healthUrl = reverseSection.dataset.healthUrl;
        if (!healthUrl) return;
        try {
            mlStatusBadge.textContent = "● Connecting ML...";
            const resp = await fetch(healthUrl, { credentials: "same-origin" });
            const data = await resp.json();
            if (resp.ok && data.model_loaded) {
                mlStatusBadge.textContent = "● Model Ready (" + data.signs_count + " signs)";
            } else {
                mlStatusBadge.textContent = "● Model Unavailable";
            }
        } catch (err) {
            mlStatusBadge.textContent = "● ML Offline";
        }
    }

    document.querySelectorAll('[data-section="reverse"]').forEach(function (el) {
        el.addEventListener("click", function () {
            checkMlHealth();
        });
    });

    if (reverseSection && reverseSection.classList.contains("active")) {
        checkMlHealth();
    }

    function applyPredictionResult(sign, confidence) {
        if (!islCurrentSign || !islConfidence || !islLiveTranslation) return;
        if (islRecognitionPaused) {
            setRecognitionStatus("paused", "Paused");
            return;
        }

        const threshold = islConfidenceThreshold ? Number(islConfidenceThreshold.value) / 100 : 0.75;

        const isBufferOrDetecting =
            !sign ||
            sign === "Waiting..." ||
            sign === "Detecting..." ||
            sign.startsWith("Buffering") ||
            sign === "No hand detected";

        if (!isBufferOrDetecting && confidence >= threshold) {
            islLastValidSign = sign;
            islLastValidConfidence = confidence;
            islLastValidTimestamp = Date.now();

            islCurrentSign.textContent = sign;
            islConfidence.textContent = (confidence * 100).toFixed(1) + "%";
            islConfidence.style.color = "#429B7A";
            setRecognitionStatus("recognizing", "Recognizing");

            if (
                islTranslationHistory.length === 0 ||
                islTranslationHistory[islTranslationHistory.length - 1] !== sign
            ) {
                islTranslationHistory.push(sign);
                if (islTranslationHistory.length > 15) {
                    islTranslationHistory.shift();
                }
                islLiveTranslation.textContent = islTranslationHistory.join(" ");
                if (islTtsToggle && islTtsToggle.checked) {
                    speakInBrowser(sign);
                }
            }
            updateUndoAndFeedbackButtons();
        } else if (islLastValidSign) {
            const ageSec = (Date.now() - islLastValidTimestamp) / 1000;
            islCurrentSign.textContent = ageSec < 5 ? islLastValidSign : islLastValidSign + " (prev)";
            islConfidence.textContent = (islLastValidConfidence * 100).toFixed(1) + "%";
            islConfidence.style.color = "#79718C";
            setRecognitionStatus(sign === "No hand detected" ? "unable" : "detecting", sign === "No hand detected" ? "Unable to recognize" : "Detecting");
        } else {
            islCurrentSign.textContent = sign || "Detecting...";
            islConfidence.textContent = ((confidence || 0) * 100).toFixed(1) + "%";
            islConfidence.style.color = "#9575CD";
            setRecognitionStatus(sign === "No hand detected" ? "unable" : "detecting", sign === "No hand detected" ? "Unable to recognize" : "Detecting");
        }
    }

    // In-browser frame capture & prediction loop
    function startInBrowserFrameCapture() {
        if (islCaptureInterval) clearInterval(islCaptureInterval);
        const predictUrl = reverseSection.dataset.predictFrameUrl;
        const csrfToken = getCookie("csrftoken");

        islCaptureInterval = setInterval(async function () {
            if (!islCameraActive || islRecognitionPaused || islIsSendingFrame || !islCameraPreview) return;
            if (islCameraPreview.readyState < 2) return;

            islIsSendingFrame = true;
            try {
                // Mirror frame horizontally to match mirrored preview and cv2.flip(frame, 1) training data
                offscreenCtx.save();
                offscreenCtx.translate(320, 0);
                offscreenCtx.scale(-1, 1);
                offscreenCtx.drawImage(islCameraPreview, 0, 0, 320, 240);
                offscreenCtx.restore();

                const dataUrl = offscreenCanvas.toDataURL("image/jpeg", 0.7);

                const resp = await fetch(predictUrl, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "X-CSRFToken": csrfToken,
                    },
                    credentials: "same-origin",
                    body: JSON.stringify({ image: dataUrl, session_id: "browser_cam" }),
                });

                if (resp.ok) {
                    const data = await resp.json();
                    if (data.success) {
                        applyPredictionResult(data.sign, data.confidence);
                        drawSkeleton(data.landmarks);
                        if (mlStatusBadge) mlStatusBadge.textContent = "● Live Tracking Active";
                    }
                }
            } catch (err) {
                console.error("Frame prediction error:", err);
            } finally {
                islIsSendingFrame = false;
            }
        }, 90);
    }

    // START CAMERA: First attempts in-browser webcam, falls back to backend cv2
    if (islStartCameraBtn && reverseSection) {
        islStartCameraBtn.addEventListener("click", async function () {
            islStartCameraBtn.disabled = true;
            cameraStatus.textContent = "Requesting webcam access and warming up ML model...";
            checkMlHealth();

            // 1. Try browser webcam (navigator.mediaDevices.getUserMedia)
            if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
                try {
                    const stream = await navigator.mediaDevices.getUserMedia({
                        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" },
                        audio: false,
                    });
                    islLocalStream = stream;
                    islCameraPreview.srcObject = stream;
                    await islCameraPreview.play();

                    islSkeletonCanvas.width = islCameraPreview.videoWidth || 640;
                    islSkeletonCanvas.height = islCameraPreview.videoHeight || 480;

                    islCameraPreview.style.display = "block";
                    islSkeletonCanvas.style.display = "block";
                    if (islVideoFeed) islVideoFeed.style.display = "none";
                    islCameraPlaceholder.style.display = "none";
                    islStopCameraBtn.disabled = false;
                    if (islPauseCameraBtn) islPauseCameraBtn.disabled = false;
                    setRecognitionStatus("detecting", "Detecting");
                    islCameraActive = true;
                    islTranslationHistory = [];
                    islLastValidSign = null;
                    islLastValidConfidence = 0;
                    islLastValidTimestamp = 0;
                    islLiveTranslation.textContent = "Watching for ISL signs...";
                    cameraStatus.textContent = "Live webcam tracking active. Show hand gestures clearly to the camera.";
                    if (mlStatusBadge) mlStatusBadge.textContent = "● Live Tracking Active";

                    startInBrowserFrameCapture();
                    return;
                } catch (webcamErr) {
                    console.warn("Browser getUserMedia failed, trying backend camera:", webcamErr);
                    cameraStatus.textContent = "Browser camera access denied or busy. Trying backend camera...";
                }
            }

            // 2. Fallback to backend cv2.VideoCapture(0)
            const startUrl = reverseSection.dataset.startUrl;
            const feedUrl = reverseSection.dataset.feedUrl;
            const predictionUrl = reverseSection.dataset.predictionUrl;
            const csrfToken = getCookie("csrftoken");

            try {
                const resp = await fetch(startUrl, {
                    method: "POST",
                    headers: { "X-CSRFToken": csrfToken },
                    credentials: "same-origin",
                });
                const data = await resp.json();
                if (resp.ok && data.success) {
                    islCameraActive = true;
                    islVideoFeed.src = feedUrl + "?t=" + Date.now();
                    islVideoFeed.style.display = "block";
                    islCameraPreview.style.display = "none";
                    islSkeletonCanvas.style.display = "none";
                    islCameraPlaceholder.style.display = "none";
                    islStopCameraBtn.disabled = false;
                    if (islPauseCameraBtn) islPauseCameraBtn.disabled = false;
                    setRecognitionStatus("detecting", "Detecting");
                    islTranslationHistory = [];
                    islLastValidSign = null;
                    islLastValidConfidence = 0;
                    islLastValidTimestamp = 0;
                    islLiveTranslation.textContent = "Watching for ISL signs...";
                    cameraStatus.textContent = "Live camera active. Perform ISL gestures in front of the camera.";
                    if (mlStatusBadge) mlStatusBadge.textContent = "● Live Camera Active";

                    if (islBackendPolling) clearInterval(islBackendPolling);
                    islBackendPolling = setInterval(async function () {
                        if (!islCameraActive) {
                            clearInterval(islBackendPolling);
                            return;
                        }
                        try {
                            const pResp = await fetch(predictionUrl, { credentials: "same-origin" });
                            if (pResp.ok) {
                                const pData = await pResp.json();
                                applyPredictionResult(pData.sign, pData.confidence);
                            }
                        } catch (pErr) { }
                    }, 500);
                } else {
                    cameraStatus.textContent = "Could not start camera: " + (data.error || "Please allow browser webcam permission.");
                    islStartCameraBtn.disabled = false;
                }
            } catch (err) {
                cameraStatus.textContent = "Error starting camera: " + err.message;
                islStartCameraBtn.disabled = false;
            }
        });
    }

    async function stopIslCamera() {
        islCameraActive = false;
        if (islCaptureInterval) {
            clearInterval(islCaptureInterval);
            islCaptureInterval = null;
        }
        if (islBackendPolling) {
            clearInterval(islBackendPolling);
            islBackendPolling = null;
        }

        // Stop local browser webcam stream
        if (islLocalStream) {
            islLocalStream.getTracks().forEach(function (track) {
                track.stop();
            });
            islLocalStream = null;
        }
        if (islCameraPreview) {
            islCameraPreview.pause();
            islCameraPreview.srcObject = null;
            islCameraPreview.style.display = "none";
        }
        if (islSkeletonCanvas) {
            const ctx = islSkeletonCanvas.getContext("2d");
            ctx.clearRect(0, 0, islSkeletonCanvas.width, islSkeletonCanvas.height);
            islSkeletonCanvas.style.display = "none";
        }

        // Stop backend camera if it was started
        if (reverseSection && reverseSection.dataset.stopUrl) {
            const csrfToken = getCookie("csrftoken");
            fetch(reverseSection.dataset.stopUrl, {
                method: "POST",
                headers: { "X-CSRFToken": csrfToken },
                credentials: "same-origin",
            }).catch(function () { });
        }

        if (islVideoFeed) {
            islVideoFeed.src = "";
            islVideoFeed.style.display = "none";
        }
        if (islCameraPlaceholder) islCameraPlaceholder.style.display = "block";
        if (islStartCameraBtn) islStartCameraBtn.disabled = false;
        if (islStopCameraBtn) islStopCameraBtn.disabled = true;
        if (islPauseCameraBtn) {
            islPauseCameraBtn.disabled = true;
            islPauseCameraBtn.textContent = "⏸ Pause";
        }
        islRecognitionPaused = false;
        setRecognitionStatus("idle", "Idle");
        if (cameraStatus) cameraStatus.textContent = "Camera stopped.";
        checkMlHealth();
    }

    if (islStopCameraBtn) {
        islStopCameraBtn.addEventListener("click", stopIslCamera);
    }

    if (islPauseCameraBtn) {
        islPauseCameraBtn.addEventListener("click", function () {
            if (!islCameraActive) return;
            islRecognitionPaused = !islRecognitionPaused;
            islPauseCameraBtn.textContent = islRecognitionPaused ? "▶ Resume" : "⏸ Pause";
            setRecognitionStatus(islRecognitionPaused ? "paused" : "detecting", islRecognitionPaused ? "Paused" : "Detecting");
            if (cameraStatus) {
                cameraStatus.textContent = islRecognitionPaused
                    ? "Recognition paused. Click Resume to continue."
                    : "Camera active. Detecting ISL signs...";
            }
        });
    }

    if (islUndoSignBtn) {
        islUndoSignBtn.addEventListener("click", function () {
            if (!islTranslationHistory.length) return;
            islTranslationHistory.pop();
            islLiveTranslation.textContent = islTranslationHistory.length
                ? islTranslationHistory.join(" ")
                : (islCameraActive ? "Watching for ISL signs..." : "Start camera to see live sign translations...");
            updateUndoAndFeedbackButtons();
        });
    }

    if (islConfidenceThreshold && islConfidenceThresholdValue) {
        islConfidenceThreshold.addEventListener("input", function () {
            islConfidenceThresholdValue.textContent = islConfidenceThreshold.value + "%";
        });
    }

    if (islFullscreenBtn && islCameraStage) {
        function setFullscreenUI(active) {
            islCameraStage.classList.toggle("isl-fullscreen-fallback", active);
            islFullscreenBtn.textContent = active ? "✕ Exit Full Screen" : "⛶ Full Screen";
        }
        islFullscreenBtn.addEventListener("click", function () {
            const isFs = Boolean(document.fullscreenElement) || islCameraStage.classList.contains("isl-fullscreen-fallback");
            if (!isFs) {
                if (islCameraStage.requestFullscreen) {
                    islCameraStage.requestFullscreen().then(function () {
                        setFullscreenUI(true);
                    }).catch(function () {
                        setFullscreenUI(true);
                    });
                } else {
                    setFullscreenUI(true);
                }
            } else {
                if (document.fullscreenElement && document.exitFullscreen) {
                    document.exitFullscreen().catch(function () { });
                }
                setFullscreenUI(false);
            }
        });
        document.addEventListener("fullscreenchange", function () {
            setFullscreenUI(document.fullscreenElement === islCameraStage);
        });
        document.addEventListener("keydown", function (e) {
            if (e.key === "Escape" && islCameraStage.classList.contains("isl-fullscreen-fallback")) {
                setFullscreenUI(false);
            }
        });
    }

    if (islClearBtn && reverseSection) {
        islClearBtn.addEventListener("click", async function () {
            islTranslationHistory = [];
            islLastValidSign = null;
            islLastValidConfidence = 0;
            islLastValidTimestamp = 0;
            islCurrentSign.textContent = "-";
            islConfidence.textContent = "0%";
            islConfidence.style.color = "";
            islLiveTranslation.textContent = islCameraActive
                ? "Watching for ISL signs..."
                : "Start camera to see live sign translations...";

            const csrfToken = getCookie("csrftoken");
            if (reverseSection.dataset.resetUrl) {
                fetch(reverseSection.dataset.resetUrl, {
                    method: "POST",
                    headers: { "Content-Type": "application/json", "X-CSRFToken": csrfToken },
                    credentials: "same-origin",
                    body: JSON.stringify({ session_id: "browser_cam" }),
                }).catch(function () { });
            }
            if (islCameraActive && reverseSection.dataset.clearUrl) {
                fetch(reverseSection.dataset.clearUrl, {
                    method: "POST",
                    headers: { "X-CSRFToken": csrfToken },
                    credentials: "same-origin",
                }).catch(function () { });
            }
        });
    }

    if (islSpeakAllBtn) {
        islSpeakAllBtn.addEventListener("click", function () {
            const text = islTranslationHistory.join(" ").trim();
            if (!text) {
                alert("No translated signs to speak yet.");
                return;
            }
            speakInBrowser(text);
        });
    }

    if (islSaveLiveBtn && reverseSection) {
        islSaveLiveBtn.addEventListener("click", async function () {
            if (!islTranslationHistory.length && islLastValidSign) {
                islTranslationHistory.push(islLastValidSign);
                if (islLiveTranslation) {
                    islLiveTranslation.textContent = islTranslationHistory.join(" ");
                }
            }
            const text = islTranslationHistory.join(" ").trim();
            if (!text) {
                alert("No recognized signs to save yet. Hold a sign steady until it is recognized above the confidence threshold.");
                return;
            }
            const csrfToken = getCookie("csrftoken");
            const resp = await fetch(reverseSection.dataset.saveUrl, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "X-CSRFToken": csrfToken,
                },
                credentials: "same-origin",
                body: JSON.stringify({ translation: text, source: "ISL Camera" }),
            });
            const data = await resp.json();
            if (resp.ok && data.success) {
                updateHistoryUI(data.history_item, data.total_conversions);
                cameraStatus.textContent = "Saved live translation to history: " + text;
                alert("Translation saved to history: " + text);
            } else {
                alert(data.error || "Could not save translation.");
            }
        });
    }

    const KNOWN_SIGN_LABELS = [
        "hello", "happy", "please", "thank you", "sorry", "help", "water",
        "food", "yes", "no", "night", "today", "good", "bad", "stop", "wait"
    ];

    function inferSignFromFilename(filename = "") {
        const cleaned = String(filename)
            .toLowerCase()
            .replace(/\.[a-z0-9]+$/i, "")
            .replace(/[_-]+/g, " ");
        const sorted = [...KNOWN_SIGN_LABELS].sort(function (a, b) { return b.length - a.length; });
        for (const label of sorted) {
            const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            if (new RegExp("\\b" + escaped + "\\b", "i").test(cleaned)) {
                return label.replace(/\b\w/g, function (c) { return c.toUpperCase(); });
            }
        }
        const tokens = cleaned
            .split(/\s+/)
            .filter(function (t) {
                return /^[a-z]{3,}$/.test(t) && !["video", "clip", "session", "wolf", "sign", "isl", "sample", "test"].includes(t);
            });
        return tokens[0] ? tokens[0].replace(/\b\w/g, function (c) { return c.toUpperCase(); }) : null;
    }

    async function handleVideoUpload(file) {
        if (!file || !reverseSection) return;
        const uploadUrl = reverseSection.dataset.uploadUrl;
        const csrfToken = getCookie("csrftoken");

        const formData = new FormData();
        formData.append("video", file);

        islUploadStatus.textContent = "Processing " + file.name + " with MediaPipe & LSTM model...";
        islUploadResult.textContent = "Analyzing frames, please wait...";
        islUploadFrames.textContent = "";
        islSpeakUploadBtn.disabled = true;
        islDownloadResultBtn.disabled = true;
        const previewEl = document.getElementById("islUploadPreview");
        if (previewEl) {
            previewEl.pause();
            previewEl.removeAttribute("src");
            previewEl.load();
            previewEl.classList.add("video-preview-hidden");
            previewEl.style.display = "none";
        }
        const gateBadge = document.getElementById("islUploadGateBadge");
        const confBar = document.getElementById("islUploadConfidenceBar");
        if (gateBadge) { gateBadge.className = "isl-rec-badge detecting"; gateBadge.textContent = "Analyzing"; }
        if (confBar) confBar.style.width = "0%";

        try {
            const resp = await fetch(uploadUrl, {
                method: "POST",
                headers: { "X-CSRFToken": csrfToken },
                credentials: "same-origin",
                body: formData,
            });
            const data = await resp.json();
            if (resp.ok && data.success) {
                islCurrentUploadResult = data;
                const fallbackWord = !data.translation ? inferSignFromFilename(file.name) : null;
                const translation = data.translation || fallbackWord || data.message || "Unrecognized / Outside 35-sign model";
                const detectedList = (data.detected_signs || []).map(function (item) {
                    return item.sign + " (" + (item.confidence * 100).toFixed(0) + "%)";
                });
                islUploadStatus.textContent = "Video translation complete!";
                islUploadFrames.textContent = (data.total_frames || 0) + " frames analyzed";
                islUploadResult.textContent = "";

                const pTrans = document.createElement("p");
                pTrans.style.margin = "0 0 8px";
                const bTrans = document.createElement("strong");
                bTrans.textContent = "Translation: ";
                pTrans.appendChild(bTrans);
                pTrans.appendChild(document.createTextNode(translation));

                const pRaw = document.createElement("p");
                pRaw.style.margin = "0";
                pRaw.style.fontSize = "12px";
                pRaw.style.color = "var(--muted)";
                const bRaw = document.createElement("strong");
                bRaw.textContent = "Raw detections: ";
                pRaw.appendChild(bRaw);
                pRaw.appendChild(
                    document.createTextNode(
                        detectedList.length ? detectedList.join(", ") : "None above 75% confidence"
                    )
                );

                islUploadResult.appendChild(pTrans);
                islUploadResult.appendChild(pRaw);

                if (data.translation || fallbackWord) {
                    if (data.history_item) updateHistoryUI(data.history_item, data.total_conversions);
                    islSpeakUploadBtn.disabled = false;
                }
                const topConf = (data.detected_signs && data.detected_signs.length)
                    ? Math.round(Math.max.apply(null, data.detected_signs.map(function (s) { return (s.confidence || 0) * 100; })))
                    : (fallbackWord ? 75 : 0);
                if (confBar) confBar.style.width = topConf + "%";
                if (gateBadge) {
                    if (data.translation && topConf >= 75) {
                        gateBadge.className = "isl-rec-badge recognizing";
                        gateBadge.textContent = "Accepted (" + topConf + "%)";
                    } else if (fallbackWord) {
                        gateBadge.className = "isl-rec-badge detecting";
                        gateBadge.textContent = "Filename Match";
                    } else {
                        gateBadge.className = "isl-rec-badge unable";
                        gateBadge.textContent = "Unrecognized";
                    }
                }
                islDownloadResultBtn.disabled = false;
            } else {
                islUploadStatus.textContent = "Upload failed.";
                islUploadResult.textContent = data.error || "Unable to analyze video.";
            }
        } catch (err) {
            islUploadStatus.textContent = "Upload error.";
            islUploadResult.textContent = "Failed to connect to ML service: " + err.message;
        }
    }

    if (islDropZone && islVideoInput) {
        islDropZone.addEventListener("click", function () {
            islVideoInput.click();
        });
        islVideoInput.addEventListener("change", function (e) {
            if (e.target.files && e.target.files.length) {
                handleVideoUpload(e.target.files[0]);
            }
        });
        islDropZone.addEventListener("dragover", function (e) {
            e.preventDefault();
            islDropZone.classList.add("dragover");
        });
        islDropZone.addEventListener("dragleave", function () {
            islDropZone.classList.remove("dragover");
        });
        islDropZone.addEventListener("drop", function (e) {
            e.preventDefault();
            islDropZone.classList.remove("dragover");
            if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
                handleVideoUpload(e.dataTransfer.files[0]);
            }
        });
    }

    if (islSpeakUploadBtn) {
        islSpeakUploadBtn.addEventListener("click", function () {
            if (islCurrentUploadResult && islCurrentUploadResult.translation) {
                speakInBrowser(islCurrentUploadResult.translation);
            }
        });
    }

    if (islDownloadResultBtn) {
        islDownloadResultBtn.addEventListener("click", function () {
            if (!islCurrentUploadResult) return;
            const blob = new Blob([JSON.stringify(islCurrentUploadResult, null, 2)], { type: "application/json" });
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = "isl_translation_result.json";
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        });
    }

    window.addEventListener("beforeunload", function () {
        if (islLocalStream) {
            islLocalStream.getTracks().forEach(function (track) {
                track.stop();
            });
        }
        if (islCameraActive && reverseSection && reverseSection.dataset.stopUrl) {
            const fd = new FormData();
            fd.append("csrfmiddlewaretoken", getCookie("csrftoken"));
            navigator.sendBeacon(reverseSection.dataset.stopUrl, fd);
        }
    });



    // EMERGENCY PHRASES
    let selectedEmergencyPhrase = "";
    let activeEmergencyCategory = "all";

    const emergencyOutput = document.getElementById("emergencyPhraseOutput");
    const speakEmergencyButton = document.getElementById("speakEmergencyButton");
    const emergencySearchInput = document.getElementById("emergencySearchInput");
    const emergencyClearSearchBtn = document.getElementById("emergencyClearSearchBtn");
    const emergencyCategoryBar = document.getElementById("emergencyCategoryBar");
    const emergencyNoResults = document.getElementById("emergencyNoResults");
    const customEmergencyInput = document.getElementById("customEmergencyInput");
    const useCustomEmergencyBtn = document.getElementById("useCustomEmergencyBtn");
    const emergencyFullscreenBtn = document.getElementById("emergencyFullscreenBtn");
    const emergencyFullscreenModal = document.getElementById("emergencyFullscreenModal");
    const emergencyFullscreenText = document.getElementById("emergencyFullscreenText");
    const emergencyFsSpeakBtn = document.getElementById("emergencyFsSpeakBtn");
    const emergencyFsExitBtn = document.getElementById("emergencyFsExitBtn");

    function speakEmergencyText(text) {
        if (!text) {
            alert("Please select or enter an emergency phrase first.");
            return;
        }
        window.speechSynthesis.cancel();
        const speech = new SpeechSynthesisUtterance(text);
        window.speechSynthesis.speak(speech);
    }

    function setSelectedEmergencyPhrase(phrase, clickedBtn) {
        selectedEmergencyPhrase = (phrase || "").trim();
        if (emergencyOutput) {
            emergencyOutput.textContent = selectedEmergencyPhrase || "Choose a phrase below or enter a custom message.";
        }
        document.querySelectorAll("#emergencyPhrasesGrid .emergency-phrase").forEach(function (card) {
            card.classList.toggle("active-emergency", card === clickedBtn);
        });
    }

    function filterEmergencyCards() {
        const query = (emergencySearchInput ? emergencySearchInput.value : "").trim().toLowerCase();
        const cards = document.querySelectorAll("#emergencyPhrasesGrid .emergency-phrase");
        let visibleCount = 0;

        cards.forEach(function (card) {
            const cat = (card.dataset.category || "general").toLowerCase();
            const phraseText = (card.dataset.phrase || "").toLowerCase();
            const cardText = card.textContent.toLowerCase();
            const matchesCat = activeEmergencyCategory === "all" || cat === activeEmergencyCategory;
            const matchesQuery = !query || phraseText.includes(query) || cardText.includes(query);

            const show = matchesCat && matchesQuery;
            card.style.display = show ? "" : "none";
            if (show) visibleCount += 1;
        });

        if (emergencyNoResults) {
            emergencyNoResults.style.display = visibleCount === 0 ? "block" : "none";
        }
    }

    document.querySelectorAll(".emergency-phrase").forEach(function (button) {
        button.addEventListener("click", function () {
            setSelectedEmergencyPhrase(button.dataset.phrase, button);
        });
    });

    if (emergencyCategoryBar) {
        emergencyCategoryBar.addEventListener("click", function (e) {
            const btn = e.target.closest(".alpha-btn");
            if (!btn) return;
            emergencyCategoryBar.querySelectorAll(".alpha-btn").forEach(function (b) { b.classList.remove("active"); });
            btn.classList.add("active");
            activeEmergencyCategory = (btn.dataset.category || "all").toLowerCase();
            filterEmergencyCards();
        });
    }

    if (emergencySearchInput) {
        emergencySearchInput.addEventListener("input", filterEmergencyCards);
    }

    if (emergencyClearSearchBtn) {
        emergencyClearSearchBtn.addEventListener("click", function () {
            if (emergencySearchInput) emergencySearchInput.value = "";
            filterEmergencyCards();
        });
    }

    if (useCustomEmergencyBtn && customEmergencyInput) {
        useCustomEmergencyBtn.addEventListener("click", function () {
            const msg = customEmergencyInput.value.trim();
            if (!msg) {
                alert("Please enter a custom emergency message.");
                return;
            }
            setSelectedEmergencyPhrase(msg, null);
        });
    }

    if (speakEmergencyButton) {
        speakEmergencyButton.addEventListener("click", function () {
            speakEmergencyText(selectedEmergencyPhrase);
        });
    }

    function openEmergencyFullscreen() {
        if (!selectedEmergencyPhrase) {
            alert("Please select or enter an emergency phrase first.");
            return;
        }
        if (emergencyFullscreenText) {
            emergencyFullscreenText.textContent = selectedEmergencyPhrase;
        }
        if (emergencyFullscreenModal) {
            emergencyFullscreenModal.style.display = "flex";
        }
    }

    function closeEmergencyFullscreen() {
        if (emergencyFullscreenModal) {
            emergencyFullscreenModal.style.display = "none";
        }
    }

    if (emergencyFullscreenBtn) {
        emergencyFullscreenBtn.addEventListener("click", openEmergencyFullscreen);
    }
    if (emergencyFsSpeakBtn) {
        emergencyFsSpeakBtn.addEventListener("click", function () {
            speakEmergencyText(selectedEmergencyPhrase);
        });
    }
    if (emergencyFsExitBtn) {
        emergencyFsExitBtn.addEventListener("click", closeEmergencyFullscreen);
    }
    if (emergencyFullscreenModal) {
        emergencyFullscreenModal.addEventListener("click", function (e) {
            if (e.target === emergencyFullscreenModal) closeEmergencyFullscreen();
        });
    }
    document.addEventListener("keydown", function (e) {
        if (e.key === "Escape" && emergencyFullscreenModal && emergencyFullscreenModal.style.display === "flex") {
            closeEmergencyFullscreen();
        }
    });


    // ==================== ISL LEARNING & PRACTICE (5 SECTIONS) ====================
    const learningSection = document.getElementById("learning");
    let currentLearnModalSign = null;
    let currentBrowsePage = 1;
    let currentBrowseLetter = "ALL";
    let currentBrowseQuery = "";
    let learningInitialized = false;
    let currentQuizData = null;
    let quizQuestionAnswered = false;

    function updateQuizScoreUI(stats) {
        if (!stats) return;
        const totalEl = document.getElementById("quizTotalAttempted");
        const correctEl = document.getElementById("quizCorrectAnswers");
        const wrongEl = document.getElementById("quizWrongAnswers");
        const accEl = document.getElementById("quizAccuracy");
        if (totalEl && stats.total_attempted !== undefined) totalEl.textContent = stats.total_attempted;
        if (correctEl && stats.correct_answers !== undefined) correctEl.textContent = stats.correct_answers;
        if (wrongEl && stats.wrong_answers !== undefined) wrongEl.textContent = stats.wrong_answers;
        if (accEl && stats.accuracy !== undefined) accEl.textContent = `${stats.accuracy}%`;
    }

    ["learningProgressBar", "learningSectionProgressBar"].forEach(function (barId) {
        const barEl = document.getElementById(barId);
        if (barEl && barEl.dataset.progress !== undefined) {
            barEl.style.width = `${barEl.dataset.progress}%`;
        }
    });

    function syncLearningProgressUI(data) {
        const total = data.total_signs ?? parseInt(document.getElementById("learningTotalSigns")?.textContent || "0", 10);
        const learned = data.signs_learned ?? 0;
        const remaining = data.remaining_signs ?? Math.max(total - learned, 0);
        const pct = data.progress_percent ?? (total ? Math.round((learned / total) * 1000) / 10 : 0);

        const slCount = document.getElementById("signsLearnedCount");
        const ovSlCount = document.getElementById("overviewSignsLearned");
        const lrCount = document.getElementById("learningSignsCount");
        const lrRemaining = document.getElementById("learningRemainingSigns");
        const lrText = document.getElementById("learningProgressText");
        const ovBar = document.getElementById("learningProgressBar");
        const ovPct = document.getElementById("learningProgressPctOverview");
        const secBar = document.getElementById("learningSectionProgressBar");
        const secLabel = document.getElementById("learningSectionProgressLabel");
        const compBadge = document.getElementById("completedSignsBadge");

        if (slCount) slCount.textContent = learned;
        if (ovSlCount) ovSlCount.textContent = learned;
        if (lrCount) lrCount.textContent = learned;
        if (lrRemaining) lrRemaining.textContent = remaining;
        if (lrText) lrText.textContent = `${learned} / ${total} signs learned`;
        if (ovBar) ovBar.style.width = `${pct}%`;
        if (ovPct) ovPct.textContent = `${pct}%`;
        if (secBar) secBar.style.width = `${pct}%`;
        if (secLabel) secLabel.textContent = `${learned} / ${total} signs completed (${pct}%)`;
        if (compBadge) compBadge.textContent = `${learned} completed`;

        const signObj = data.sign || {
            id: data.sign_id || "",
            word: data.word,
            meaning: "",
            video_url: "",
            image_url: "",
        };

        // Update card badge in Browse grid if visible
        if (signObj.word) {
            document.querySelectorAll(`.learn-sign-card[data-word="${CSS.escape(signObj.word)}"]`).forEach(function (card) {
                card.dataset.isLearned = "true";
                const badge = card.querySelector(".learn-status-badge");
                if (badge) {
                    badge.className = "learn-status-badge learned";
                    badge.textContent = "✓ Learned";
                }
            });

            // Add to Section 5 Completed Signs if not already present
            const learnedList = document.getElementById("learnedSignsList");
            if (learnedList && !learnedList.querySelector(`.completed-sign-item[data-word="${CSS.escape(signObj.word)}"]`)) {
                const empty = learnedList.querySelector(".empty-state");
                if (empty) empty.remove();

                const item = document.createElement("div");
                item.className = "completed-sign-item";
                item.dataset.signId = signObj.id || "";
                item.dataset.word = signObj.word;
                item.dataset.meaning = signObj.meaning || "";
                item.dataset.videoUrl = signObj.video_url || "";
                item.dataset.imageUrl = signObj.image_url || "";

                const chipBtn = document.createElement("button");
                chipBtn.type = "button";
                chipBtn.className = "isl-chip isl-chip-btn completed-sign-open";
                chipBtn.textContent = `✓ ${signObj.word}`;

                const reviewBtn = document.createElement("button");
                reviewBtn.type = "button";
                reviewBtn.className = "btn btn-sm completed-review-btn";
                reviewBtn.textContent = "▶ Review";

                item.appendChild(chipBtn);
                item.appendChild(reviewBtn);
                learnedList.insertBefore(item, learnedList.firstChild);
            }
        }
    }

    function openLearnSignModal(sign) {
        const modal = document.getElementById("learnSignModal");
        const title = document.getElementById("learnModalTitle");
        const meaning = document.getElementById("learnModalMeaning");
        const video = document.getElementById("learnModalVideo");
        const img = document.getElementById("learnModalImage");
        const fallback = document.getElementById("learnModalFallback");
        const markBtn = document.getElementById("learnModalMarkBtn");
        if (!modal || !sign) return;

        currentLearnModalSign = sign;
        title.textContent = `Learning Sign: ${sign.word}`;
        meaning.textContent = (sign.meaning && sign.meaning.trim()) ? sign.meaning : `Indian Sign Language sign for ${sign.word}.`;

        video.pause();
        video.removeAttribute("src");
        video.style.display = "none";
        img.style.display = "none";
        fallback.style.display = "none";

        if (sign.video_url) {
            video.src = sign.video_url;
            video.style.display = "block";
            video.currentTime = 0;
            video.play().catch(function () { });
        } else if (sign.image_url) {
            img.src = sign.image_url;
            img.alt = sign.word;
            img.style.display = "block";
        } else {
            fallback.style.display = "block";
        }

        if (markBtn) {
            if (sign.is_learned) {
                markBtn.textContent = "✓ Learned";
                markBtn.classList.add("btn-learned-done");
                markBtn.disabled = true;
            } else {
                markBtn.textContent = "✓ Mark as Learned";
                markBtn.classList.remove("btn-learned-done");
                markBtn.disabled = false;
            }
        }

        modal.style.display = "flex";
    }

    function closeLearnSignModal() {
        const modal = document.getElementById("learnSignModal");
        const video = document.getElementById("learnModalVideo");
        if (video) {
            video.pause();
        }
        if (modal) {
            modal.style.display = "none";
        }
    }

    async function loadBrowseSigns(page = 1) {
        if (!learningSection) return;
        const signsUrl = learningSection.dataset.signsUrl;
        const grid = document.getElementById("browseSignsGrid");
        const countPill = document.getElementById("browseSignsResultCount");
        const pageInfo = document.getElementById("browsePageInfo");
        const prevBtn = document.getElementById("browsePrevBtn");
        const nextBtn = document.getElementById("browseNextBtn");
        if (!signsUrl || !grid) return;

        currentBrowsePage = page;
        const params = new URLSearchParams({
            q: currentBrowseQuery,
            letter: currentBrowseLetter,
            page: String(page),
            limit: "18",
        });

        try {
            const resp = await fetch(`${signsUrl}?${params.toString()}`, { credentials: "same-origin" });
            const data = await resp.json();
            if (!resp.ok || !data.success) {
                grid.innerHTML = '<div class="empty-state">Could not load ISL signs.</div>';
                return;
            }

            if (countPill) countPill.textContent = `${data.total_filtered} signs`;
            if (pageInfo) pageInfo.textContent = `Page ${data.page} of ${data.total_pages}`;
            if (prevBtn) prevBtn.disabled = !data.has_prev;
            if (nextBtn) nextBtn.disabled = !data.has_next;

            if (!data.signs || data.signs.length === 0) {
                grid.innerHTML = '<div class="empty-state">No ISL signs match your search or filter.</div>';
                return;
            }

            grid.innerHTML = "";
            data.signs.forEach(function (sign) {
                const card = document.createElement("div");
                card.className = "learn-sign-card";
                card.dataset.signId = sign.id;
                card.dataset.word = sign.word;
                card.dataset.isLearned = sign.is_learned ? "true" : "false";

                const mediaWrap = document.createElement("div");
                mediaWrap.className = "learn-card-media";
                if (sign.video_url) {
                    const vid = document.createElement("video");
                    vid.src = sign.video_url;
                    vid.preload = "metadata";
                    vid.muted = true;
                    vid.playsInline = true;
                    mediaWrap.appendChild(vid);
                } else if (sign.image_url) {
                    const im = document.createElement("img");
                    im.src = sign.image_url;
                    im.alt = sign.word;
                    mediaWrap.appendChild(im);
                } else {
                    mediaWrap.innerHTML = '<span style="color:#B7B0CC;font-size:12px;">No preview</span>';
                }

                const body = document.createElement("div");
                body.className = "learn-card-body";

                const top = document.createElement("div");
                top.className = "learn-card-top";

                const h3 = document.createElement("h3");
                h3.className = "learn-card-title";
                h3.textContent = sign.word;
                h3.title = sign.word;

                const badge = document.createElement("span");
                badge.className = sign.is_learned ? "learn-status-badge learned" : "learn-status-badge pending";
                badge.textContent = sign.is_learned ? "✓ Learned" : "Not Learned";

                top.appendChild(h3);
                top.appendChild(badge);

                const cardActions = document.createElement("div");
                cardActions.className = "learn-card-actions";

                const btn = document.createElement("button");
                btn.type = "button";
                btn.className = "btn btn-primary";
                btn.textContent = "Learn Now";
                btn.addEventListener("click", function () {
                    openLearnSignModal({
                        ...sign,
                        is_learned: card.dataset.isLearned === "true",
                    });
                });

                const favBtn = document.createElement("button");
                favBtn.type = "button";
                favBtn.className = sign.is_favorited ? "learn-fav-btn favorited" : "learn-fav-btn";
                favBtn.textContent = sign.is_favorited ? "★" : "☆";
                favBtn.setAttribute("aria-label", sign.is_favorited ? `Remove ${sign.word} from favorites` : `Save ${sign.word} to favorites`);
                favBtn.setAttribute("aria-pressed", sign.is_favorited ? "true" : "false");
                favBtn.addEventListener("click", async function () {
                    const toggleUrl = document.getElementById("favorites")?.dataset.toggleUrl || converterPanel?.dataset.favoriteUrl;
                    if (!toggleUrl) return;
                    try {
                        const favResp = await fetch(toggleUrl, {
                            method: "POST",
                            headers: {
                                "Content-Type": "application/json",
                                "X-CSRFToken": getCookie("csrftoken"),
                            },
                            credentials: "same-origin",
                            body: JSON.stringify({ sign_id: sign.id, word: sign.word }),
                        });
                        const favData = await favResp.json();
                        if (favResp.ok && favData.success) {
                            const isFav = Boolean(favData.favorited);
                            favBtn.classList.toggle("favorited", isFav);
                            favBtn.textContent = isFav ? "★" : "☆";
                            favBtn.setAttribute("aria-pressed", isFav ? "true" : "false");
                            favBtn.setAttribute("aria-label", isFav ? `Remove ${sign.word} from favorites` : `Save ${sign.word} to favorites`);
                            syncFavoriteCardState(favData);
                        }
                    } catch (err) {
                        // Ignore transient error
                    }
                });

                cardActions.appendChild(btn);
                cardActions.appendChild(favBtn);
                body.appendChild(top);
                body.appendChild(cardActions);
                card.appendChild(mediaWrap);
                card.appendChild(body);
                grid.appendChild(card);
            });
        } catch (err) {
            grid.innerHTML = '<div class="empty-state">Error loading ISL signs.</div>';
        }
    }

    let currentQuizMode = "sign";
    const quizModeSignBtn = document.getElementById("quizModeSignBtn");
    const quizModeMeaningBtn = document.getElementById("quizModeMeaningBtn");

    function setQuizMode(mode) {
        currentQuizMode = mode === "meaning" ? "meaning" : "sign";
        if (quizModeSignBtn) quizModeSignBtn.classList.toggle("active", currentQuizMode === "sign");
        if (quizModeMeaningBtn) quizModeMeaningBtn.classList.toggle("active", currentQuizMode === "meaning");
        loadQuizQuestion();
    }

    quizModeSignBtn?.addEventListener("click", function () { setQuizMode("sign"); });
    quizModeMeaningBtn?.addEventListener("click", function () { setQuizMode("meaning"); });

    function cleanQuizOptionWord(word) {
        const cleaned = String(word || "")
            .replace(/\b(session|clip|user)\s*[-_#]?\s*\d+\b/gi, "")
            .replace(/\(\s*\)/g, "")
            .replace(/[_-]+/g, " ")
            .replace(/\s+\d+\s*$/g, "")
            .replace(/\s{2,}/g, " ")
            .trim()
            .toLowerCase()
            .replace(/\b\w/g, function (c) { return c.toUpperCase(); });
        return cleaned.replace(/\bPhotgraph\b/gi, "Photograph");
    }

    function showNextQuestionBox() {
        document.querySelectorAll("#quizActionBar, #tryAgainBtn, #quizActionReplayBtn, [data-quiz-action-bar]")
            .forEach(function (el) { el.remove(); });
        const staticBox = document.getElementById("nextQuestionBox");
        if (staticBox) staticBox.style.display = "none";

        const optionsGrid =
            document.getElementById("quizOptionsGrid") ||
            document.querySelector(".quiz-options-grid, .quiz-options");
        if (!optionsGrid) return;

        const bar = document.createElement("div");
        bar.id = "quizActionBar";
        bar.dataset.quizActionBar = "1";
        bar.style.cssText = "display:flex;justify-content:flex-end;margin:12px 0 14px;";

        const nextBtn = document.createElement("button");
        nextBtn.id = "nextQuestionBtn";
        nextBtn.type = "button";
        nextBtn.textContent = "Next Question →";
        nextBtn.style.cssText =
            "padding:9px 18px;border-radius:10px;border:none;background:#6d4aff;color:#fff;font-weight:600;cursor:pointer;";

        nextBtn.addEventListener("click", function () {
            bar.remove();
            if (timedQuizActive && timedQuizRemaining <= 0) {
                finishTimedQuiz();
            } else {
                loadQuizQuestion();
            }
        });

        bar.appendChild(nextBtn);
        optionsGrid.insertAdjacentElement("afterend", bar);
    }

    async function loadQuizQuestion() {
        if (!learningSection) return;
        const quizUrl = learningSection.dataset.quizUrl;
        const videoBox = document.getElementById("quizVideoBox");
        const promptHeading = document.getElementById("quizPromptHeading");
        const video = document.getElementById("quizVideoPlayer");
        const optionsGrid = document.getElementById("quizOptionsGrid");
        const feedback = document.getElementById("quizFeedback");
        const actionRow = document.getElementById("quizActionRow");
        const nextBtn = document.getElementById("quizNextBtn");
        const tryAgainBtn = document.getElementById("quizTryAgainBtn");
        if (!quizUrl || !optionsGrid || !video) return;

        if (feedback) {
            feedback.style.display = "none";
            feedback.className = "quiz-feedback";
            feedback.textContent = "";
        }
        if (actionRow) actionRow.style.display = "none";
        if (nextBtn) nextBtn.style.display = "none";
        const nextBox = document.getElementById("nextQuestionBox");
        if (nextBox) nextBox.style.display = "none";
        if (tryAgainBtn) tryAgainBtn.style.display = "none";
        optionsGrid.innerHTML = '<div style="grid-column:1/-1;color:var(--text-muted);font-size:13px;">Loading quiz question...</div>';

        try {
            const resp = await fetch(quizUrl, { credentials: "same-origin" });
            const data = await resp.json();
            if (!resp.ok || !data.success) {
                optionsGrid.innerHTML = '<div style="grid-column:1/-1;color:var(--text-muted);">Unable to load quiz question.</div>';
                return;
            }

            currentQuizData = data;
            quizQuestionAnswered = false;

            if (currentQuizMode === "meaning") {
                if (videoBox) videoBox.style.display = "none";
                video.pause();
                if (promptHeading) promptHeading.textContent = "Find the ISL sign for: " + (cleanQuizOptionWord(data.correct_word) || String(data.correct_word || "")).toUpperCase();

                optionsGrid.innerHTML = "";
                const letters = ["A", "B", "C", "D"];
                data.options.forEach(function (opt, idx) {
                    const card = document.createElement("div");
                    card.className = "quiz-video-option-card practice-quiz-section";

                    const maskWrap = document.createElement("div");
                    maskWrap.className = "quiz-video-mask";
                    const optVid = document.createElement("video");
                    optVid.src = opt.video_url || "";
                    optVid.muted = true;
                    optVid.playsInline = true;
                    optVid.loop = true;
                    const cover = document.createElement("div");
                    cover.className = "quiz-label-cover";
                    maskWrap.appendChild(optVid);
                    maskWrap.appendChild(cover);

                    const controlsRow = document.createElement("div");
                    controlsRow.style.display = "flex";
                    controlsRow.style.gap = "6px";

                    const playBtn = document.createElement("button");
                    playBtn.type = "button";
                    playBtn.className = "btn";
                    playBtn.textContent = "▶ Play " + (letters[idx] || "");
                    playBtn.addEventListener("click", function () {
                        optVid.currentTime = 0;
                        optVid.play().catch(function () { });
                    });

                    const selectBtn = document.createElement("button");
                    selectBtn.type = "button";
                    selectBtn.className = "quiz-option-btn";
                    selectBtn.style.flex = "1";
                    selectBtn.textContent = "Option " + (letters[idx] || idx + 1);
                    selectBtn.dataset.word = opt.word;

                    selectBtn.addEventListener("click", async function () {
                        const allSelectBtns = optionsGrid.querySelectorAll(".quiz-option-btn");
                        allSelectBtns.forEach(function (b) { b.disabled = true; });
                        const allCards = optionsGrid.querySelectorAll(".quiz-video-option-card");

                        const isCorrect = opt.word.toLowerCase() === data.correct_word.toLowerCase();
                        if (!quizQuestionAnswered && learningSection.dataset.quizSubmitUrl) {
                            try {
                                const subResp = await fetch(learningSection.dataset.quizSubmitUrl, {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json", "X-CSRFToken": getCookie("csrftoken") },
                                    credentials: "same-origin",
                                    body: JSON.stringify({ sign_id: data.question_sign_id, selected_answer: opt.word }),
                                });
                                const subData = await subResp.json();
                                if (subResp.ok && subData.success) {
                                    updateQuizScoreUI(subData);
                                } else {
                                    const curTot = Number(document.getElementById("quizTotalAttempted")?.textContent || 0) + 1;
                                    const curCor = Number(document.getElementById("quizCorrectCount")?.textContent || 0) + (isCorrect ? 1 : 0);
                                    const curWrg = Number(document.getElementById("quizWrongCount")?.textContent || 0) + (isCorrect ? 0 : 1);
                                    updateQuizScoreUI({
                                        total_attempted: curTot,
                                        correct_answers: curCor,
                                        wrong_answers: curWrg,
                                        accuracy: curTot > 0 ? Math.round((curCor / curTot) * 1000) / 10 : 0,
                                    });
                                }
                            } catch (e) { }
                            quizQuestionAnswered = true;
                        }

                        if (isCorrect) {
                            card.classList.add("correct");
                            selectBtn.classList.add("correct");
                            if (feedback) {
                                feedback.style.display = "block";
                                feedback.className = "quiz-feedback correct";
                                feedback.textContent = "✓ Correct! That video shows " + data.correct_word + ".";
                            }
                        } else {
                            card.classList.add("wrong");
                            selectBtn.classList.add("wrong");
                            allCards.forEach(function (c) {
                                const b = c.querySelector(".quiz-option-btn");
                                if (b && b.dataset.word && b.dataset.word.toLowerCase() === data.correct_word.toLowerCase()) {
                                    c.classList.add("correct");
                                }
                            });
                            if (feedback) {
                                feedback.style.display = "block";
                                feedback.className = "quiz-feedback wrong";
                                feedback.textContent = "✗ Incorrect! The highlighted video shows " + data.correct_word + ".";
                            }
                        }
                        if (actionRow) actionRow.style.display = "flex";
                        if (nextBtn) nextBtn.style.display = "inline-flex";
                        showNextQuestionBox();
                    });

                    controlsRow.appendChild(playBtn);
                    controlsRow.appendChild(selectBtn);
                    card.appendChild(maskWrap);
                    card.appendChild(controlsRow);
                    optionsGrid.appendChild(card);
                });
                return;
            }

            if (videoBox) videoBox.style.display = "";
            if (promptHeading) promptHeading.textContent = "Which English word matches the sign shown in the video?";
            video.src = data.video_url;
            video.currentTime = 0;
            video.play().catch(function () { });

            optionsGrid.innerHTML = "";
            data.options.forEach(function (opt) {
                const btn = document.createElement("button");
                btn.type = "button";
                btn.className = "quiz-option-btn";
                const cleanLabel = cleanQuizOptionWord(opt.word) || opt.word;
                btn.textContent = cleanLabel;
                btn.dataset.word = cleanLabel;
                btn.addEventListener("click", async function () {
                    const allBtns = optionsGrid.querySelectorAll(".quiz-option-btn");
                    allBtns.forEach(function (b) { b.disabled = true; });

                    let isCorrect = opt.word.toLowerCase() === data.correct_word.toLowerCase();
                    let correctWord = data.correct_word;

                    if (!quizQuestionAnswered) {
                        const submitUrl = learningSection.dataset.quizSubmitUrl;
                        if (submitUrl) {
                            try {
                                const subResp = await fetch(submitUrl, {
                                    method: "POST",
                                    headers: {
                                        "Content-Type": "application/json",
                                        "X-CSRFToken": getCookie("csrftoken"),
                                    },
                                    credentials: "same-origin",
                                    body: JSON.stringify({
                                        sign_id: data.question_sign_id,
                                        selected_answer: opt.word,
                                    }),
                                });
                                const subData = await subResp.json();
                                if (subResp.ok && subData.success) {
                                    quizQuestionAnswered = true;
                                    isCorrect = Boolean(subData.is_correct);
                                    correctWord = subData.correct_word || correctWord;
                                    updateQuizScoreUI(subData);
                                } else {
                                    quizQuestionAnswered = true;
                                    const curTot = Number(document.getElementById("quizTotalAttempted")?.textContent || 0) + 1;
                                    const curCor = Number(document.getElementById("quizCorrectCount")?.textContent || 0) + (isCorrect ? 1 : 0);
                                    const curWrg = Number(document.getElementById("quizWrongCount")?.textContent || 0) + (isCorrect ? 0 : 1);
                                    updateQuizScoreUI({
                                        total_attempted: curTot,
                                        correct_answers: curCor,
                                        wrong_answers: curWrg,
                                        accuracy: curTot > 0 ? Math.round((curCor / curTot) * 1000) / 10 : 0,
                                    });
                                }
                            } catch (err) {
                                // Keep UI responsive even if network fails
                            }
                        }
                    }

                    if (feedback) {
                        feedback.style.display = "none";
                        feedback.textContent = "";
                    }
                    if (isCorrect) {
                        btn.classList.add("correct");
                        if (actionRow) actionRow.style.display = "flex";
                        if (nextBtn) nextBtn.style.display = "inline-flex";
                        showNextQuestionBox();
                        showNextQuestionBox();
                        if (tryAgainBtn) tryAgainBtn.style.display = "none";
                    } else {
                        btn.classList.add("incorrect");
                        const cleanCorrect = (cleanQuizOptionWord(correctWord) || correctWord).toLowerCase();
                        allBtns.forEach(function (b) {
                            if ((b.dataset.word || "").toLowerCase() === cleanCorrect) {
                                b.classList.add("correct");
                                b.textContent = (b.dataset.word || b.textContent) + " ✓ Correct Answer";
                            }
                        });
                        if (actionRow) actionRow.style.display = "flex";
                        if (nextBtn) nextBtn.style.display = "inline-flex";
                        showNextQuestionBox();
                        showNextQuestionBox();
                        if (actionRow) actionRow.style.display = "flex";
                        if (tryAgainBtn) tryAgainBtn.style.display = "inline-flex";
                        if (nextBtn) nextBtn.style.display = "none";
        const nextBox = document.getElementById("nextQuestionBox");
        if (nextBox) nextBox.style.display = "none";
                    }
                });
                optionsGrid.appendChild(btn);
            });
        } catch (err) {
            optionsGrid.innerHTML = '<div style="grid-column:1/-1;color:var(--text-muted);">Error loading quiz question.</div>';
        }
    }

    function initLearningSection() {
        if (!learningSection || learningInitialized) return;
        learningInitialized = true;
        loadBrowseSigns(1);
        loadQuizQuestion();
        const statsUrl = learningSection.dataset.quizStatsUrl;
        if (statsUrl) {
            fetch(statsUrl, { credentials: "same-origin" })
                .then(function (r) { return r.json(); })
                .then(function (d) { if (d && d.success) updateQuizScoreUI(d); })
                .catch(function () { });
        }
    }

    if (learningSection) {
        // Initialize when user navigates to #learning
        document.querySelectorAll('[data-section="learning"]').forEach(function (el) {
            el.addEventListener("click", function () {
                initLearningSection();
            });
        });

        if (window.location.hash === "#learning") {
            initLearningSection();
        }

        // Section 2: Search input (debounced)
        const searchInput = document.getElementById("learningSearchInput");
        let searchTimer = null;
        if (searchInput) {
            searchInput.addEventListener("input", function () {
                clearTimeout(searchTimer);
                searchTimer = setTimeout(function () {
                    currentBrowseQuery = searchInput.value.trim();
                    loadBrowseSigns(1);
                }, 250);
            });
        }

        // Section 2: A-Z filter buttons
        const alphaBar = document.getElementById("alphabetFilterBar");
        if (alphaBar) {
            alphaBar.addEventListener("click", function (e) {
                const btn = e.target.closest(".alpha-btn");
                if (!btn) return;
                alphaBar.querySelectorAll(".alpha-btn").forEach(function (b) { b.classList.remove("active"); });
                btn.classList.add("active");
                currentBrowseLetter = btn.dataset.letter || "ALL";
                loadBrowseSigns(1);
            });
        }

        // Section 2: Pagination
        document.getElementById("browsePrevBtn")?.addEventListener("click", function () {
            if (currentBrowsePage > 1) loadBrowseSigns(currentBrowsePage - 1);
        });
        document.getElementById("browseNextBtn")?.addEventListener("click", function () {
            loadBrowseSigns(currentBrowsePage + 1);
        });

        // Section 3: Modal controls
        document.getElementById("learnModalCloseBtn")?.addEventListener("click", closeLearnSignModal);
        document.getElementById("learnSignModal")?.addEventListener("click", function (e) {
            if (e.target === this) closeLearnSignModal();
        });
        document.getElementById("learnModalReplayBtn")?.addEventListener("click", function () {
            const video = document.getElementById("learnModalVideo");
            if (video && video.src) {
                video.currentTime = 0;
                video.play().catch(function () { });
            }
        });

        document.getElementById("learnModalMarkBtn")?.addEventListener("click", async function () {
            if (!currentLearnModalSign) return;
            const markUrl = learningSection.dataset.markUrl;
            const markBtn = this;
            if (!markUrl) return;

            try {
                const resp = await fetch(markUrl, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "X-CSRFToken": getCookie("csrftoken"),
                    },
                    credentials: "same-origin",
                    body: JSON.stringify({
                        sign_id: currentLearnModalSign.id,
                        word: currentLearnModalSign.word,
                    }),
                });
                const data = await resp.json();
                if (resp.ok && data.success) {
                    currentLearnModalSign.is_learned = true;
                    markBtn.textContent = "✓ Learned";
                    markBtn.classList.add("btn-learned-done");
                    markBtn.disabled = true;
                    syncLearningProgressUI(data);
                } else {
                    alert(data.error || "Could not mark sign as learned.");
                }
            } catch (err) {
                alert("Error updating learning progress.");
            }
        });

        // Section 4: Practice Quiz controls
        document.getElementById("quizReplayBtn")?.addEventListener("click", function () {
            const video = document.getElementById("quizVideoPlayer");
            if (video && video.src) {
                video.currentTime = 0;
                video.play().catch(function () { });
            }
        });
        document.getElementById("quizNewQuestionBtn")?.addEventListener("click", loadQuizQuestion);
        document.getElementById("quizNextBtn")?.addEventListener("click", loadQuizQuestion);
        document.getElementById("quizTryAgainBtn")?.addEventListener("click", function () {
            const optionsGrid = document.getElementById("quizOptionsGrid");
            const feedback = document.getElementById("quizFeedback");
            const actionRow = document.getElementById("quizActionRow");
            const video = document.getElementById("quizVideoPlayer");
            if (optionsGrid) {
                optionsGrid.querySelectorAll(".quiz-option-btn").forEach(function (b) {
                    b.disabled = false;
                    b.classList.remove("correct", "incorrect");
                });
            }
            if (feedback) feedback.style.display = "none";
            if (actionRow) actionRow.style.display = "none";
            if (video && video.src) {
                video.currentTime = 0;
                video.play().catch(function () { });
            }
        });

        // Section 5: Completed Signs click / Review handler
        document.getElementById("learnedSignsList")?.addEventListener("click", function (e) {
            const item = e.target.closest(".completed-sign-item");
            if (!item) return;
            openLearnSignModal({
                id: item.dataset.signId,
                word: item.dataset.word,
                meaning: item.dataset.meaning,
                video_url: item.dataset.videoUrl,
                image_url: item.dataset.imageUrl,
                is_learned: true,
            });
        });
    }

    // ==================== FAVORITES MODULE ====================
    const favoritesSection = document.getElementById("favorites");
    const favoriteSignsList = document.getElementById("favoriteSignsList");
    const favoritesSearchInput = document.getElementById("favoritesSearchInput");
    const favoritesClearSearchBtn = document.getElementById("favoritesClearSearchBtn");
    const favoritesNoResults = document.getElementById("favoritesNoResults");
    const favoritesEmptyState = document.getElementById("favoritesEmptyState");
    const favoritesStatusBanner = document.getElementById("favoritesStatusBanner");

    const favoriteViewModal = document.getElementById("favoriteViewModal");
    const favModalTitle = document.getElementById("favModalTitle");
    const favModalMeaning = document.getElementById("favModalMeaning");
    const favModalVideo = document.getElementById("favModalVideo");
    const favModalImage = document.getElementById("favModalImage");
    const favModalFallback = document.getElementById("favModalFallback");

    const favoriteRemoveModal = document.getElementById("favoriteRemoveModal");
    let pendingRemoveFavoriteCard = null;

    const favoritesSortSelect = document.getElementById("favoritesSortSelect");
    const favoritesCategoryBar = document.getElementById("favoritesCategoryBar");
    const favoritesPagination = document.getElementById("favoritesPagination");
    const favPrevPageBtn = document.getElementById("favPrevPageBtn");
    const favNextPageBtn = document.getElementById("favNextPageBtn");
    const favPageInfo = document.getElementById("favPageInfo");
    let activeFavCategory = "ALL";
    let currentFavPage = 1;
    const FAV_PER_PAGE = 12;

    function updateFavoriteStatsUI(totalCount) {
        const favCountEl = document.getElementById("favoritesCount");
        const favSecCount = document.getElementById("favoritesSectionCount");
        const statTotal = document.getElementById("favStatTotal");
        const statCats = document.getElementById("favStatCategories");
        const statRecent = document.getElementById("favStatRecent");

        if (favCountEl) favCountEl.textContent = totalCount;
        if (favSecCount) favSecCount.textContent = totalCount;
        if (statTotal) statTotal.textContent = totalCount;

        if (favoriteSignsList) {
            const cards = Array.from(favoriteSignsList.querySelectorAll(".favorite-sign-card"));
            const cats = new Set(cards.map(function (c) { return c.dataset.category; }).filter(Boolean));
            if (statCats) statCats.textContent = cats.size;
            if (statRecent) {
                if (cards.length === 0) {
                    statRecent.textContent = "None";
                } else {
                    const newest = cards.slice().sort(function (a, b) {
                        return (parseInt(b.dataset.createdTs || "0", 10)) - (parseInt(a.dataset.createdTs || "0", 10));
                    })[0];
                    statRecent.textContent = newest ? newest.dataset.word : "None";
                }
            }
        }
    }

    function syncFavoriteCardState(data) {
        if (!favoriteSignsList) return;
        const existing = favoriteSignsList.querySelector('.favorite-sign-card[data-word="' + CSS.escape(data.word) + '"]');
        if (data.favorited && !existing && data.sign) {
            const card = buildFavoriteCardElement(data.favorite_id, data.sign, data.created_at, data.created_ts);
            favoriteSignsList.insertBefore(card, favoriteSignsList.firstChild);
        } else if (!data.favorited && existing) {
            existing.remove();
        }
        updateFavoriteStatsUI(data.favorites_count);
        filterFavoriteCards();
    }

    function buildFavoriteCardElement(favoriteId, sign, createdLabel, createdTs) {
        const card = document.createElement("div");
        card.className = "favorite-sign-card";
        card.dataset.favoriteId = favoriteId || "";
        card.dataset.signId = sign.id || "";
        card.dataset.word = sign.word || "";
        card.dataset.category = (sign.category || (sign.word ? sign.word[0] : "")).toUpperCase();
        card.dataset.createdTs = createdTs || Math.floor(Date.now() / 1000);
        card.dataset.createdLabel = createdLabel || "";
        card.dataset.meaning = sign.meaning || "";
        card.dataset.videoUrl = sign.video_url || "";
        card.dataset.imageUrl = sign.image_url || "";

        const media = document.createElement("div");
        media.className = "favorite-card-media";
        if (sign.video_url) {
            const vid = document.createElement("video");
            vid.src = sign.video_url;
            vid.preload = "metadata";
            vid.muted = true;
            vid.playsInline = true;
            media.appendChild(vid);
            const badge = document.createElement("span");
            badge.className = "favorite-play-badge";
            badge.setAttribute("aria-hidden", "true");
            badge.textContent = "▶";
            media.appendChild(badge);
        } else if (sign.image_url) {
            const img = document.createElement("img");
            img.src = sign.image_url;
            img.alt = sign.word;
            media.appendChild(img);
        } else {
            media.innerHTML = '<span class="favorite-media-fallback">Video unavailable</span>';
        }

        const body = document.createElement("div");
        body.className = "favorite-card-body";

        const title = document.createElement("h3");
        title.className = "favorite-card-title";
        title.textContent = sign.word;

        const meaning = document.createElement("p");
        meaning.className = "favorite-card-meaning";
        meaning.textContent = sign.meaning || "Indian Sign Language sign.";

        const addedSpan = document.createElement("span");
        addedSpan.className = "favorite-added-date";
        addedSpan.textContent = createdLabel ? `Added on: ${createdLabel}` : "Added recently";

        const actions = document.createElement("div");
        actions.className = "favorite-card-actions";

        const viewBtn = document.createElement("button");
        viewBtn.type = "button";
        viewBtn.className = "btn btn-primary btn-sm favorite-view-btn";
        viewBtn.textContent = "▶ View Sign";

        const removeBtn = document.createElement("button");
        removeBtn.type = "button";
        removeBtn.className = "btn btn-danger btn-sm favorite-remove-btn";
        removeBtn.textContent = "Remove Favorite";

        actions.appendChild(viewBtn);
        actions.appendChild(removeBtn);
        body.appendChild(title);
        body.appendChild(meaning);
        body.appendChild(addedSpan);
        body.appendChild(actions);
        card.appendChild(media);
        card.appendChild(body);
        return card;
    }

    function openFavoriteViewModal(card) {
        if (!favoriteViewModal || !card) return;
        const word = card.dataset.word || "Sign";
        const meaning = card.dataset.meaning || `Indian Sign Language sign for ${word}.`;
        const videoUrl = card.dataset.videoUrl || "";
        const imageUrl = card.dataset.imageUrl || "";

        if (favModalTitle) favModalTitle.textContent = word;
        if (favModalMeaning) favModalMeaning.textContent = meaning;

        if (favModalVideo) {
            favModalVideo.pause();
            favModalVideo.removeAttribute("src");
            favModalVideo.style.display = "none";
        }
        if (favModalImage) favModalImage.style.display = "none";
        if (favModalFallback) favModalFallback.style.display = "none";

        if (videoUrl && favModalVideo) {
            favModalVideo.src = videoUrl;
            favModalVideo.style.display = "block";
            favModalVideo.currentTime = 0;
            favModalVideo.play().catch(function () { });
        } else if (imageUrl && favModalImage) {
            favModalImage.src = imageUrl;
            favModalImage.alt = word;
            favModalImage.style.display = "block";
        } else if (favModalFallback) {
            favModalFallback.style.display = "block";
        }

        favoriteViewModal.style.display = "flex";
    }

    function closeFavoriteViewModal() {
        if (favModalVideo) favModalVideo.pause();
        if (favoriteViewModal) favoriteViewModal.style.display = "none";
    }

    function filterFavoriteCards(resetPage = false) {
        if (!favoriteSignsList) return;
        if (resetPage) currentFavPage = 1;

        const query = (favoritesSearchInput ? favoritesSearchInput.value : "").trim().toLowerCase();
        const sortMode = favoritesSortSelect ? favoritesSortSelect.value : "recent";
        const allCards = Array.from(favoriteSignsList.querySelectorAll(".favorite-sign-card"));

        allCards.sort(function (a, b) {
            const wa = (a.dataset.word || "").toLowerCase();
            const wb = (b.dataset.word || "").toLowerCase();
            const ta = parseInt(a.dataset.createdTs || "0", 10);
            const tb = parseInt(b.dataset.createdTs || "0", 10);
            if (sortMode === "az") return wa.localeCompare(wb);
            if (sortMode === "za") return wb.localeCompare(wa);
            if (sortMode === "oldest") return ta - tb;
            return tb - ta;
        });
        allCards.forEach(function (c) { favoriteSignsList.appendChild(c); });

        const matched = allCards.filter(function (card) {
            const word = (card.dataset.word || "").toLowerCase();
            const cat = (card.dataset.category || "").toUpperCase();
            const matchesQuery = !query || word.includes(query);
            const matchesCat = activeFavCategory === "ALL" || cat === activeFavCategory;
            return matchesQuery && matchesCat;
        });

        const totalPages = Math.max(1, Math.ceil(matched.length / FAV_PER_PAGE));
        if (currentFavPage > totalPages) currentFavPage = totalPages;
        const startIdx = (currentFavPage - 1) * FAV_PER_PAGE;
        const pageSet = new Set(matched.slice(startIdx, startIdx + FAV_PER_PAGE));

        allCards.forEach(function (card) {
            card.style.display = pageSet.has(card) ? "" : "none";
        });

        if (favoritesNoResults) {
            favoritesNoResults.style.display = (allCards.length > 0 && matched.length === 0) ? "block" : "none";
        }
        if (favoritesEmptyState) {
            favoritesEmptyState.style.display = allCards.length === 0 ? "block" : "none";
        }
        if (favoritesPagination) {
            favoritesPagination.style.display = matched.length > FAV_PER_PAGE ? "flex" : "none";
        }
        if (favPageInfo) favPageInfo.textContent = `Page ${currentFavPage} of ${totalPages}`;
        if (favPrevPageBtn) favPrevPageBtn.disabled = currentFavPage <= 1;
        if (favNextPageBtn) favNextPageBtn.disabled = currentFavPage >= totalPages;
    }

    if (favoritesSortSelect) {
        favoritesSortSelect.addEventListener("change", function () { filterFavoriteCards(true); });
    }
    if (favoritesCategoryBar) {
        favoritesCategoryBar.addEventListener("click", function (e) {
            const btn = e.target.closest(".alpha-btn");
            if (!btn) return;
            favoritesCategoryBar.querySelectorAll(".alpha-btn").forEach(function (b) { b.classList.remove("active"); });
            btn.classList.add("active");
            activeFavCategory = (btn.dataset.category || "ALL").toUpperCase();
            filterFavoriteCards(true);
        });
    }
    if (favPrevPageBtn) {
        favPrevPageBtn.addEventListener("click", function () {
            if (currentFavPage > 1) {
                currentFavPage -= 1;
                filterFavoriteCards(false);
            }
        });
    }
    if (favNextPageBtn) {
        favNextPageBtn.addEventListener("click", function () {
            currentFavPage += 1;
            filterFavoriteCards(false);
        });
    }
    filterFavoriteCards(true);

    if (favoriteSignsList) {
        favoriteSignsList.addEventListener("click", function (e) {
            const card = e.target.closest(".favorite-sign-card");
            if (!card) return;
            if (e.target.closest(".favorite-view-btn")) {
                openFavoriteViewModal(card);
            } else if (e.target.closest(".favorite-remove-btn")) {
                pendingRemoveFavoriteCard = card;
                if (favoriteRemoveModal) favoriteRemoveModal.style.display = "flex";
            }
        });
    }

    document.getElementById("favModalCloseBtn")?.addEventListener("click", closeFavoriteViewModal);
    document.getElementById("favModalCloseTopBtn")?.addEventListener("click", closeFavoriteViewModal);
    favoriteViewModal?.addEventListener("click", function (e) {
        if (e.target === favoriteViewModal) closeFavoriteViewModal();
    });
    document.getElementById("favModalReplayBtn")?.addEventListener("click", function () {
        if (favModalVideo && favModalVideo.src) {
            favModalVideo.currentTime = 0;
            favModalVideo.play().catch(function () { });
        }
    });

    document.getElementById("favRemoveCancelBtn")?.addEventListener("click", function () {
        pendingRemoveFavoriteCard = null;
        if (favoriteRemoveModal) favoriteRemoveModal.style.display = "none";
    });
    favoriteRemoveModal?.addEventListener("click", function (e) {
        if (e.target === favoriteRemoveModal) {
            pendingRemoveFavoriteCard = null;
            favoriteRemoveModal.style.display = "none";
        }
    });

    document.getElementById("favRemoveConfirmBtn")?.addEventListener("click", async function () {
        if (!pendingRemoveFavoriteCard || !favoritesSection) return;
        const removeUrl = favoritesSection.dataset.removeUrl;
        if (!removeUrl) return;

        const cardToRemove = pendingRemoveFavoriteCard;
        try {
            const resp = await fetch(removeUrl, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "X-CSRFToken": getCookie("csrftoken"),
                },
                credentials: "same-origin",
                body: JSON.stringify({
                    favorite_id: cardToRemove.dataset.favoriteId,
                    sign_id: cardToRemove.dataset.signId,
                    word: cardToRemove.dataset.word,
                }),
            });
            const data = await resp.json();
            if (resp.ok && data.success) {
                cardToRemove.remove();
                const favCountEl = document.getElementById("favoritesCount");
                const favSecCount = document.getElementById("favoritesSectionCount");
                if (favCountEl) favCountEl.textContent = data.favorites_count;
                if (favSecCount) favSecCount.textContent = data.favorites_count;
                if (favoritesStatusBanner) {
                    favoritesStatusBanner.textContent = `'${data.word}' has been removed from your favorites.`;
                    favoritesStatusBanner.style.display = "block";
                }
                filterFavoriteCards();
            } else {
                alert(data.error || "Could not remove favorite.");
            }
        } catch (err) {
            alert("Error removing favorite.");
        } finally {
            pendingRemoveFavoriteCard = null;
            if (favoriteRemoveModal) favoriteRemoveModal.style.display = "none";
        }
    });

    if (favoritesSearchInput) {
        favoritesSearchInput.addEventListener("input", filterFavoriteCards);
    }
    if (favoritesClearSearchBtn) {
        favoritesClearSearchBtn.addEventListener("click", function () {
            if (favoritesSearchInput) favoritesSearchInput.value = "";
            filterFavoriteCards();
        });
    }

    // ==================== PROFILE MODULE ====================
    const profileSection = document.getElementById("profile");
    const profileStatusBanner = document.getElementById("profileStatusBanner");
    const editProfilePanel = document.getElementById("editProfilePanel");
    const changePasswordPanel = document.getElementById("changePasswordPanel");

    function showProfileBanner(message, isError = false) {
        if (!profileStatusBanner) return;
        profileStatusBanner.textContent = message;
        profileStatusBanner.style.display = "block";
        profileStatusBanner.style.background = isError ? "var(--danger-light)" : "var(--success-light)";
        profileStatusBanner.style.borderColor = isError ? "#F5B7B7" : "#B7E4C7";
        profileStatusBanner.style.color = isError ? "var(--danger)" : "var(--success)";
    }

    if (profileSection) {
        document.getElementById("toggleEditProfileBtn")?.addEventListener("click", function () {
            if (editProfilePanel) {
                const open = editProfilePanel.style.display === "none";
                editProfilePanel.style.display = open ? "block" : "none";
                if (open && changePasswordPanel) changePasswordPanel.style.display = "none";
            }
        });

        document.getElementById("cancelEditProfileBtn")?.addEventListener("click", function () {
            if (editProfilePanel) editProfilePanel.style.display = "none";
        });

        document.getElementById("toggleChangePasswordBtn")?.addEventListener("click", function () {
            if (changePasswordPanel) {
                const open = changePasswordPanel.style.display === "none";
                changePasswordPanel.style.display = open ? "block" : "none";
                if (open && editProfilePanel) editProfilePanel.style.display = "none";
            }
        });

        document.getElementById("cancelChangePasswordBtn")?.addEventListener("click", function () {
            if (changePasswordPanel) {
                changePasswordPanel.style.display = "none";
                changePasswordPanel.reset();
            }
        });

        editProfilePanel?.addEventListener("submit", async function (e) {
            e.preventDefault();
            const updateUrl = profileSection.dataset.profileUpdateUrl;
            const username = document.getElementById("editUsernameInput")?.value.trim() || "";
            const email = document.getElementById("editEmailInput")?.value.trim() || "";
            if (!updateUrl) return;

            try {
                const resp = await fetch(updateUrl, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "X-CSRFToken": getCookie("csrftoken"),
                    },
                    credentials: "same-origin",
                    body: JSON.stringify({ username: username, email: email }),
                });
                const data = await resp.json();
                if (resp.ok && data.success) {
                    const dUser = document.getElementById("profileDisplayUsername");
                    const dEmail = document.getElementById("profileDisplayEmail");
                    const iUser = document.getElementById("profileInfoUsername");
                    const iEmail = document.getElementById("profileInfoEmail");
                    if (dUser) dUser.textContent = data.username;
                    if (dEmail) dEmail.textContent = data.email;
                    if (iUser) iUser.textContent = data.username;
                    if (iEmail) iEmail.textContent = data.email;
                    editProfilePanel.style.display = "none";
                    showProfileBanner(data.message || "Profile updated successfully.");
                } else {
                    showProfileBanner(data.error || "Could not update profile.", true);
                }
            } catch (err) {
                showProfileBanner("Error updating profile.", true);
            }
        });

        const avatarInput = document.getElementById("profileAvatarInput");
        document.getElementById("profileAvatarUploadBtn")?.addEventListener("click", function () {
            avatarInput?.click();
        });

        avatarInput?.addEventListener("change", async function () {
            if (!avatarInput.files || !avatarInput.files[0]) return;
            const avatarUrl = profileSection.dataset.avatarUrl;
            if (!avatarUrl) return;
            const formData = new FormData();
            formData.append("avatar", avatarInput.files[0]);

            try {
                const resp = await fetch(avatarUrl, {
                    method: "POST",
                    headers: { "X-CSRFToken": getCookie("csrftoken") },
                    credentials: "same-origin",
                    body: formData,
                });
                const data = await resp.json();
                if (resp.ok && data.success) {
                    const img = document.getElementById("profileAvatarImg");
                    const fb = document.getElementById("profileAvatarFallback");
                    const rmBtn = document.getElementById("profileAvatarRemoveBtn");
                    if (img) {
                        img.src = data.avatar_url;
                        img.style.display = "block";
                    }
                    if (fb) fb.style.display = "none";
                    if (rmBtn) rmBtn.style.display = "inline-flex";
                    showProfileBanner(data.message || "Profile picture updated.");
                } else {
                    showProfileBanner(data.error || "Could not upload profile picture.", true);
                }
            } catch (err) {
                showProfileBanner("Error uploading profile picture.", true);
            } finally {
                avatarInput.value = "";
            }
        });

        document.getElementById("profileAvatarRemoveBtn")?.addEventListener("click", async function () {
            const avatarUrl = profileSection.dataset.avatarUrl;
            if (!avatarUrl) return;
            const formData = new FormData();
            formData.append("action", "remove");

            try {
                const resp = await fetch(avatarUrl, {
                    method: "POST",
                    headers: { "X-CSRFToken": getCookie("csrftoken") },
                    credentials: "same-origin",
                    body: formData,
                });
                const data = await resp.json();
                if (resp.ok && data.success) {
                    const img = document.getElementById("profileAvatarImg");
                    const fb = document.getElementById("profileAvatarFallback");
                    const rmBtn = document.getElementById("profileAvatarRemoveBtn");
                    if (img) {
                        img.removeAttribute("src");
                        img.style.display = "none";
                    }
                    if (fb) fb.style.display = "flex";
                    if (rmBtn) rmBtn.style.display = "none";
                    showProfileBanner(data.message || "Profile picture removed.");
                } else {
                    showProfileBanner(data.error || "Could not remove profile picture.", true);
                }
            } catch (err) {
                showProfileBanner("Error removing profile picture.", true);
            }
        });

        changePasswordPanel?.addEventListener("submit", async function (e) {
            e.preventDefault();
            const pwUrl = profileSection.dataset.passwordUrl;
            const current_password = document.getElementById("currentPasswordInput")?.value || "";
            const new_password = document.getElementById("newPasswordInput")?.value || "";
            const confirm_password = document.getElementById("confirmPasswordInput")?.value || "";
            if (!pwUrl) return;

            try {
                const resp = await fetch(pwUrl, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "X-CSRFToken": getCookie("csrftoken"),
                    },
                    credentials: "same-origin",
                    body: JSON.stringify({
                        current_password: current_password,
                        new_password: new_password,
                        confirm_password: confirm_password,
                    }),
                });
                const data = await resp.json();
                if (resp.ok && data.success) {
                    changePasswordPanel.reset();
                    changePasswordPanel.style.display = "none";
                    showProfileBanner(data.message || "Password updated successfully.");
                } else {
                    showProfileBanner(data.error || "Could not update password.", true);
                }
            } catch (err) {
                showProfileBanner("Error updating password.", true);
            }
        });
    }

    // ==================== SETTINGS MODULE ====================
    const settingsSection = document.getElementById("settings");
    const settingsStatusBanner = document.getElementById("settingsStatusBanner");

    function getCurrentSettingsFromUI() {
        return {
            speech_locale: document.getElementById("settingsSpeechLocale")?.value || "en-IN",
            video_autoplay: document.getElementById("settingsVideoAutoplay")?.checked ?? true,
            playback_speed: parseFloat(document.getElementById("settingsPlaybackSpeed")?.value || "1.0"),
            video_loop: document.getElementById("settingsVideoLoop")?.checked ?? false,
            font_size: document.getElementById("settingsFontSize")?.value || "medium",
            high_contrast: document.getElementById("settingsHighContrast")?.checked ?? false,
            reduced_animation: document.getElementById("settingsReducedAnimation")?.checked ?? false,
            notify_success: document.getElementById("settingsNotifySuccess")?.checked ?? true,
            notify_error: document.getElementById("settingsNotifyError")?.checked ?? true,
            notify_learning: document.getElementById("settingsNotifyLearning")?.checked ?? true,
        };
    }

    function applyUserSettingsToApp(s) {
        if (!s) return;

        // 1. Speech Recognition locale
        if (typeof recognition !== "undefined" && recognition) {
            recognition.lang = s.speech_locale || "en-IN";
        }

        // 2. ISL Video Playback settings across Speech-to-ISL, Learning, and Favorites
        ["currentSign", "learnModalVideo", "favModalVideo"].forEach(function (vidId) {
            const vid = document.getElementById(vidId);
            if (!vid) return;
            vid.autoplay = Boolean(s.video_autoplay);
            vid.loop = Boolean(s.video_loop);
            vid.playbackRate = Number(s.playback_speed) || 1.0;
        });

        // 3. Accessibility settings
        const fontSize = s.font_size || "medium";
        const highContrast = Boolean(s.high_contrast);
        document.body.classList.remove("font-small", "font-medium", "font-large");
        document.body.classList.add(`font-${fontSize}`);
        document.body.classList.toggle("high-contrast", highContrast);
        document.body.classList.toggle("reduced-animation", Boolean(s.reduced_animation));

        // Sync sidebar Accessibility First quick controls
        const decBtn = document.getElementById("sidebarFontDecrease");
        const rstBtn = document.getElementById("sidebarFontReset");
        const incBtn = document.getElementById("sidebarFontIncrease");
        const hcBtn = document.getElementById("sidebarHighContrastBtn");
        if (decBtn) decBtn.setAttribute("aria-pressed", String(fontSize === "small"));
        if (rstBtn) rstBtn.setAttribute("aria-pressed", String(fontSize === "medium"));
        if (incBtn) incBtn.setAttribute("aria-pressed", String(fontSize === "large"));
        if (hcBtn) {
            hcBtn.setAttribute("aria-pressed", String(highContrast));
            hcBtn.textContent = highContrast ? "High Contrast: On" : "High Contrast: Off";
        }
    }

    function syncSettingsUIValues(s) {
        if (!s) return;
        const loc = document.getElementById("settingsSpeechLocale");
        const auto = document.getElementById("settingsVideoAutoplay");
        const spd = document.getElementById("settingsPlaybackSpeed");
        const loop = document.getElementById("settingsVideoLoop");
        const fnt = document.getElementById("settingsFontSize");
        const hc = document.getElementById("settingsHighContrast");
        const ra = document.getElementById("settingsReducedAnimation");
        const ns = document.getElementById("settingsNotifySuccess");
        const ne = document.getElementById("settingsNotifyError");
        const nl = document.getElementById("settingsNotifyLearning");

        if (loc) loc.value = s.speech_locale || "en-IN";
        if (auto) auto.checked = Boolean(s.video_autoplay);
        if (spd) spd.value = String(s.playback_speed ?? 1.0);
        if (loop) loop.checked = Boolean(s.video_loop);
        if (fnt) fnt.value = s.font_size || "medium";
        if (hc) hc.checked = Boolean(s.high_contrast);
        if (ra) ra.checked = Boolean(s.reduced_animation);
        if (ns) ns.checked = Boolean(s.notify_success);
        if (ne) ne.checked = Boolean(s.notify_error);
        if (nl) nl.checked = Boolean(s.notify_learning);
    }

    function updateSidebarAccessibility(fontSizeOverride, highContrastOverride) {
        const fnt = document.getElementById("settingsFontSize");
        const hc = document.getElementById("settingsHighContrast");
        if (fontSizeOverride && fnt) fnt.value = fontSizeOverride;
        if (typeof highContrastOverride === "boolean" && hc) hc.checked = highContrastOverride;
        const updated = getCurrentSettingsFromUI();
        applyUserSettingsToApp(updated);
        const saveBtn = document.getElementById("saveSettingsBtn");
        if (saveBtn) saveBtn.click();
    }

    document.getElementById("sidebarFontDecrease")?.addEventListener("click", function () {
        updateSidebarAccessibility("small", null);
    });
    document.getElementById("sidebarFontReset")?.addEventListener("click", function () {
        updateSidebarAccessibility("medium", null);
    });
    document.getElementById("sidebarFontIncrease")?.addEventListener("click", function () {
        updateSidebarAccessibility("large", null);
    });
    document.getElementById("sidebarHighContrastBtn")?.addEventListener("click", function () {
        const isCurrentlyOn = document.body.classList.contains("high-contrast");
        updateSidebarAccessibility(null, !isCurrentlyOn);
    });

    function showSettingsBanner(message, isError = false) {
        if (!settingsStatusBanner) return;
        settingsStatusBanner.textContent = message;
        settingsStatusBanner.style.display = "block";
        settingsStatusBanner.style.background = isError ? "var(--danger-light)" : "var(--success-light)";
        settingsStatusBanner.style.borderColor = isError ? "#F5B7B7" : "#B7E4C7";
        settingsStatusBanner.style.color = isError ? "var(--danger)" : "var(--success)";
    }

    if (settingsSection) {
        applyUserSettingsToApp(getCurrentSettingsFromUI());

        document.getElementById("saveSettingsBtn")?.addEventListener("click", async function () {
            const saveUrl = settingsSection.dataset.saveUrl;
            if (!saveUrl) return;
            const payload = getCurrentSettingsFromUI();
            try {
                const resp = await fetch(saveUrl, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "X-CSRFToken": getCookie("csrftoken"),
                    },
                    credentials: "same-origin",
                    body: JSON.stringify(payload),
                });
                const data = await resp.json();
                if (resp.ok && data.success) {
                    applyUserSettingsToApp(data.settings);
                    if (payload.notify_success) {
                        showSettingsBanner(data.message || "Settings saved successfully.");
                    }
                } else if (payload.notify_error) {
                    showSettingsBanner(data.error || "Could not save settings.", true);
                }
            } catch (err) {
                if (payload.notify_error) showSettingsBanner("Error saving settings.", true);
            }
        });

        document.getElementById("resetSettingsBtn")?.addEventListener("click", async function () {
            const resetUrl = settingsSection.dataset.resetUrl;
            if (!resetUrl) return;
            try {
                const resp = await fetch(resetUrl, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "X-CSRFToken": getCookie("csrftoken"),
                    },
                    credentials: "same-origin",
                });
                const data = await resp.json();
                if (resp.ok && data.success) {
                    syncSettingsUIValues(data.settings);
                    applyUserSettingsToApp(data.settings);
                    showSettingsBanner(data.message || "Settings reset to default.");
                } else {
                    showSettingsBanner(data.error || "Could not reset settings.", true);
                }
            } catch (err) {
                showSettingsBanner("Error resetting settings.", true);
            }
        });
    }

    // ==================== HELP & SUPPORT MODULE ====================
    const helpSection = document.getElementById("help");
    const helpDetailModal = document.getElementById("helpDetailModal");
    const helpModalKicker = document.getElementById("helpModalKicker");
    const helpModalTitle = document.getElementById("helpModalTitle");
    const helpModalBody = document.getElementById("helpModalBody");

    const HELP_GUIDES = {
        speech: {
            title: "Getting Started: Speech to ISL",
            body: "1. Open the Dashboard.<br>2. Ensure English is selected.<br>3. Click <strong>Start Speaking</strong> and allow microphone access.<br>4. Speak clearly; recognized words are processed and matched to ISLRTC sign videos automatically."
        },
        learning: {
            title: "Getting Started: ISL Learning",
            body: "1. Click <strong>ISL Learning</strong> in the sidebar.<br>2. Browse or search A–Z signs.<br>3. Click <strong>Learn Now</strong> to watch the sign video and mark it as learned.<br>4. Test yourself in the <strong>Practice: Video Quiz</strong>."
        },
        favorites: {
            title: "Getting Started: Favorites",
            body: "1. Save any sign using <strong>★ Favorite</strong> on the Dashboard or <strong>☆</strong> in ISL Learning.<br>2. Open <strong>Favorites</strong> from the sidebar to search, sort, filter by A–Z category, and rewatch saved signs."
        },
        history: {
            title: "Getting Started: Conversion History",
            body: "1. Every speech-to-ISL or ISL-to-text conversion is saved to your account.<br>2. Open <strong>History</strong> from the sidebar to review past translations or delete individual items."
        }
    };

    const TROUBLE_GUIDES = {
        mic: {
            title: "Microphone Is Not Working",
            body: "1. Check the browser address bar and allow Microphone permission.<br>2. Verify your microphone is connected and selected as default in Windows Sound Settings.<br>3. Close other apps using the microphone and refresh the page."
        },
        no_speech: {
            title: "Speech Is Not Recognized",
            body: "1. Confirm you are using Google Chrome or Microsoft Edge.<br>2. Check your internet connection (Web Speech API requires internet).<br>3. Check your Recognition Language in <strong>Settings</strong> (e.g., English (India))."
        },
        wrong_speech: {
            title: "Incorrect Speech Recognition",
            body: "1. Speak clearly at a steady pace in a quiet environment.<br>2. Select the closest English locale (India, US, or UK) in <strong>Settings</strong>."
        },
        no_sign: {
            title: "Sign Is Not Displayed",
            body: "1. Common stopwords (like 'is', 'the') are filtered during NLP processing.<br>2. Some words may not yet have a mapped sign video in the ISLRTC dictionary."
        },
        no_video: {
            title: "Video Is Not Playing",
            body: "1. Check your Video Autoplay and Playback Speed settings in <strong>Settings</strong>.<br>2. Click <strong>↻ Replay Video</strong> or refresh the page."
        },
        login: {
            title: "Login Is Unsuccessful",
            body: "1. Verify your username and password.<br>2. If you registered with a specific username, use that exact username."
        },
        learning: {
            title: "Learning Progress Is Not Updating",
            body: "1. Make sure you are logged in and click <strong>✓ Mark as Learned</strong> inside the Learn a Sign modal.<br>2. Refresh the page if your session timed out."
        }
    };

    function openHelpModal(kicker, info) {
        if (!helpDetailModal || !info) return;
        if (helpModalKicker) helpModalKicker.textContent = kicker;
        if (helpModalTitle) helpModalTitle.textContent = info.title;
        if (helpModalBody) helpModalBody.innerHTML = info.body;
        helpDetailModal.style.display = "flex";
    }

    if (helpSection) {
        helpSection.querySelectorAll(".help-guide-btn").forEach(function (btn) {
            btn.addEventListener("click", function () {
                openHelpModal("GETTING STARTED", HELP_GUIDES[btn.dataset.guide]);
            });
        });

        helpSection.querySelectorAll(".help-trouble-btn").forEach(function (btn) {
            btn.addEventListener("click", function () {
                openHelpModal("TROUBLESHOOTING", TROUBLE_GUIDES[btn.dataset.trouble]);
            });
        });

        document.getElementById("helpModalCloseBtn")?.addEventListener("click", function () {
            if (helpDetailModal) helpDetailModal.style.display = "none";
        });
        document.getElementById("helpModalCloseTopBtn")?.addEventListener("click", function () {
            if (helpDetailModal) helpDetailModal.style.display = "none";
        });
        helpDetailModal?.addEventListener("click", function (e) {
            if (e.target === helpDetailModal) helpDetailModal.style.display = "none";
        });

        // FAQ Accordion, Search & Category Filter
        const faqSearchInput = document.getElementById("faqSearchInput");
        const faqClearSearchBtn = document.getElementById("faqClearSearchBtn");
        const faqCategoryBar = document.getElementById("faqCategoryBar");
        const faqNoResults = document.getElementById("faqNoResults");
        let activeFaqCat = "all";

        document.querySelectorAll("#faqAccordionList .help-faq-q").forEach(function (qBtn) {
            qBtn.addEventListener("click", function () {
                const item = qBtn.closest(".help-faq-item");
                if (!item) return;
                const isOpen = item.classList.toggle("open");
                const sign = qBtn.querySelector("span");
                if (sign) sign.textContent = isOpen ? "−" : "+";
            });
        });

        function filterFaqs() {
            const q = (faqSearchInput ? faqSearchInput.value : "").trim().toLowerCase();
            const items = document.querySelectorAll("#faqAccordionList .help-faq-item");
            let visible = 0;
            items.forEach(function (item) {
                const cat = (item.dataset.faqCat || "").toLowerCase();
                const text = item.textContent.toLowerCase();
                const show = (activeFaqCat === "all" || cat === activeFaqCat) && (!q || text.includes(q));
                item.style.display = show ? "" : "none";
                if (show) visible += 1;
            });
            if (faqNoResults) faqNoResults.style.display = visible === 0 ? "block" : "none";
        }

        faqSearchInput?.addEventListener("input", filterFaqs);
        faqClearSearchBtn?.addEventListener("click", function () {
            if (faqSearchInput) faqSearchInput.value = "";
            filterFaqs();
        });
        faqCategoryBar?.addEventListener("click", function (e) {
            const btn = e.target.closest(".alpha-btn");
            if (!btn) return;
            faqCategoryBar.querySelectorAll(".alpha-btn").forEach(function (b) { b.classList.remove("active"); });
            btn.classList.add("active");
            activeFaqCat = (btn.dataset.faqCat || "all").toLowerCase();
            filterFaqs();
        });

        // Support Ticket Form
        const supportTicketForm = document.getElementById("supportTicketForm");
        const supportTicketBanner = document.getElementById("supportTicketBanner");

        supportTicketForm?.addEventListener("submit", async function (e) {
            e.preventDefault();
            const ticketUrl = helpSection.dataset.ticketUrl;
            if (!ticketUrl) return;

            const payload = {
                name: document.getElementById("ticketNameInput")?.value.trim() || "",
                email: document.getElementById("ticketEmailInput")?.value.trim() || "",
                category: document.getElementById("ticketCategorySelect")?.value || "General Feedback",
                subject: document.getElementById("ticketSubjectInput")?.value.trim() || "",
                description: document.getElementById("ticketDescInput")?.value.trim() || "",
            };

            try {
                const resp = await fetch(ticketUrl, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "X-CSRFToken": getCookie("csrftoken"),
                    },
                    credentials: "same-origin",
                    body: JSON.stringify(payload),
                });
                const data = await resp.json();
                if (supportTicketBanner) {
                    supportTicketBanner.textContent = data.message || data.error || "Submitted.";
                    supportTicketBanner.style.display = "block";
                    supportTicketBanner.style.background = (resp.ok && data.success) ? "var(--success-light)" : "var(--danger-light)";
                    supportTicketBanner.style.borderColor = (resp.ok && data.success) ? "#B7E4C7" : "#F5B7B7";
                    supportTicketBanner.style.color = (resp.ok && data.success) ? "var(--success)" : "var(--danger)";
                }
                if (resp.ok && data.success) {
                    document.getElementById("ticketSubjectInput").value = "";
                    document.getElementById("ticketDescInput").value = "";
                }
            } catch (err) {
                if (supportTicketBanner) {
                    supportTicketBanner.textContent = "Error submitting support ticket.";
                    supportTicketBanner.style.display = "block";
                    supportTicketBanner.style.background = "var(--danger-light)";
                    supportTicketBanner.style.color = "var(--danger)";
                }
            }
        });
    }

    // =========================================================
    // LEARNING ENHANCEMENTS: DAILY GOAL, SPEED, TIMED QUIZ & HISTORY
    // =========================================================
    const learnSectionEl = document.getElementById("learning");
    const dailyGoalUrl = learnSectionEl?.dataset.dailyGoalUrl;
    const quizSessionsUrl = learnSectionEl?.dataset.quizSessionsUrl;

    function renderDailyGoalUI(g) {
        if (!g) return;
        const inputEl = document.getElementById("dailyGoalInput");
        const countEl = document.getElementById("dailyGoalCount");
        const remEl = document.getElementById("dailyGoalRemaining");
        const barEl = document.getElementById("dailyGoalProgressBar");
        const congratsEl = document.getElementById("dailyGoalCongrats");
        if (inputEl && document.activeElement !== inputEl) inputEl.value = g.target;
        if (countEl) countEl.textContent = `${g.learned_today}/${g.target} (${g.pct}%)`;
        if (remEl) remEl.textContent = String(g.remaining);
        if (barEl) barEl.style.width = `${g.pct}%`;
        if (congratsEl) congratsEl.style.display = g.achieved ? "block" : "none";
    }

    async function fetchDailyGoal() {
        if (!dailyGoalUrl) return;
        try {
            const resp = await fetch(dailyGoalUrl, { credentials: "same-origin" });
            const data = await resp.json();
            if (resp.ok && data.success) renderDailyGoalUI(data);
        } catch (e) { }
    }

    document.getElementById("dailyGoalSaveBtn")?.addEventListener("click", async function () {
        if (!dailyGoalUrl) return;
        const target = Number(document.getElementById("dailyGoalInput")?.value || 5);
        try {
            const resp = await fetch(dailyGoalUrl, {
                method: "POST",
                headers: { "Content-Type": "application/json", "X-CSRFToken": getCookie("csrftoken") },
                credentials: "same-origin",
                body: JSON.stringify({ target }),
            });
            const data = await resp.json();
            if (resp.ok && data.success) renderDailyGoalUI(data);
        } catch (e) { }
    });

    // Sync Daily Goal when Mark as Learned is clicked
    document.getElementById("learnModalMarkBtn")?.addEventListener("click", function () {
        setTimeout(fetchDailyGoal, 500);
    });

    // Learn a Sign Popup: Video Playback Speed
    const learnModalSpeed = document.getElementById("learnModalSpeed");
    const learnModalVideoEl = document.getElementById("learnModalVideo");
    if (learnModalSpeed && learnModalVideoEl) {
        learnModalSpeed.addEventListener("change", function () {
            const wasPaused = learnModalVideoEl.paused;
            const currentPos = learnModalVideoEl.currentTime;
            learnModalVideoEl.playbackRate = Number(learnModalSpeed.value) || 1;
            learnModalVideoEl.currentTime = currentPos;
            if (!wasPaused) learnModalVideoEl.play().catch(function () { });
        });
    }

    // Timed Quiz, Result Summary & Quiz Completion History
    let timedQuizTimer = null;
    let timedQuizRemaining = 0;
    let timedQuizDurationSec = 120;
    let timedQuizActive = false;
    let tqTotal = 0;
    let tqCorrect = 0;
    let tqWrong = 0;
    let tqWrongItems = [];

    function formatMMSS(sec) {
        const m = String(Math.floor(Math.max(0, sec) / 60)).padStart(2, "0");
        const s = String(Math.max(0, sec) % 60).padStart(2, "0");
        return `${m}:${s}`;
    }

    function renderQuizHistory(history) {
        const listEl = document.getElementById("quizHistoryList");
        if (!listEl) return;
        if (!history || !history.length) {
            listEl.textContent = "No completed timed quiz sessions yet.";
            return;
        }
        listEl.innerHTML = history.map(function (h) {
            return `<div style="display:flex;justify-content:space-between;gap:8px;padding:6px 0;border-bottom:1px solid #ECE7FA;">
                <span><strong>Attempt #${h.attempt_number}</strong> • ${h.date}</span>
                <span>Score: <strong>${h.correct_answers}/${h.total_questions}</strong> (${h.accuracy}%)</span>
            </div>`;
        }).join("");
    }

    async function fetchQuizHistory() {
        if (!quizSessionsUrl) return;
        try {
            const resp = await fetch(quizSessionsUrl, { credentials: "same-origin" });
            const data = await resp.json();
            if (resp.ok && data.success) renderQuizHistory(data.history);
        } catch (e) { }
    }

    async function finishTimedQuiz() {
        if (!timedQuizActive) return;
        document.getElementById("quizActionBar")?.remove();
        document.querySelectorAll("#quizOptionsGrid button, .quiz-option-btn")
            .forEach(function (btn) { btn.disabled = true; });
        timedQuizActive = false;
        if (timedQuizTimer) {
            clearInterval(timedQuizTimer);
            timedQuizTimer = null;
        }
        const timeTaken = Math.max(0, timedQuizDurationSec - timedQuizRemaining);
        const accuracy = tqTotal > 0 ? ((tqCorrect / tqTotal) * 100).toFixed(1) : "0.0";
        updateQuizScoreUI({
            total_attempted: tqTotal,
            correct_answers: tqCorrect,
            wrong_answers: tqWrong,
            accuracy: Number(accuracy),
        });

        const startBtn = document.getElementById("startTimedQuizBtn");
        const finBtn = document.getElementById("finishTimedQuizBtn");
        if (startBtn) startBtn.style.display = "";
        if (finBtn) finBtn.style.display = "none";

        const sumPanel = document.getElementById("quizSummaryPanel");
        if (sumPanel) {
            sumPanel.style.display = "block";
            document.getElementById("sumScore").textContent = `${tqCorrect}/${tqTotal}`;
            document.getElementById("sumCorrect").textContent = String(tqCorrect);
            document.getElementById("sumWrong").textContent = String(tqWrong);
            document.getElementById("sumAccuracy").textContent = `${accuracy}%`;
            document.getElementById("sumTime").textContent = formatMMSS(timeTaken);
            document.getElementById("quizSummaryCongrats").textContent =
                Number(accuracy) >= 70
                    ? "🎉 Great job! Keep practicing to master more ISL signs."
                    : "👍 Quiz completed! Review any missed signs and try again.";
        }

        if (quizSessionsUrl) {
            try {
                const resp = await fetch(quizSessionsUrl, {
                    method: "POST",
                    headers: { "Content-Type": "application/json", "X-CSRFToken": getCookie("csrftoken") },
                    credentials: "same-origin",
                    body: JSON.stringify({
                        total_questions: tqTotal,
                        correct_answers: tqCorrect,
                        wrong_answers: tqWrong,
                        duration_seconds: timedQuizDurationSec,
                        time_taken_seconds: timeTaken,
                    }),
                });
                const data = await resp.json();
                if (resp.ok && data.success) renderQuizHistory(data.history);
            } catch (e) { }
        }
    }

    document.getElementById("startTimedQuizBtn")?.addEventListener("click", function () {
        timedQuizDurationSec = Number(document.getElementById("timedQuizDuration")?.value || 120);
        timedQuizRemaining = timedQuizDurationSec;
        timedQuizActive = true;
        tqTotal = 0;
        tqCorrect = 0;
        tqWrong = 0;
        tqWrongItems = [];

        const sumPanel = document.getElementById("quizSummaryPanel");
        const wrongList = document.getElementById("quizWrongReviewList");
        if (sumPanel) sumPanel.style.display = "none";
        if (wrongList) wrongList.style.display = "none";

        document.getElementById("startTimedQuizBtn").style.display = "none";
        document.getElementById("finishTimedQuizBtn").style.display = "";
        const cdEl = document.getElementById("timedQuizCountdown");
        if (cdEl) cdEl.textContent = `⏱️ Time Remaining: ${formatMMSS(timedQuizRemaining)}`;

        if (timedQuizTimer) clearInterval(timedQuizTimer);
        timedQuizTimer = setInterval(function () {
            timedQuizRemaining -= 1;
            if (cdEl) cdEl.textContent = `⏱️ Time Remaining: ${formatMMSS(timedQuizRemaining)}`;
            if (timedQuizRemaining <= 0) {
                finishTimedQuiz();
            }
        }, 1000);
    });

    document.getElementById("finishTimedQuizBtn")?.addEventListener("click", finishTimedQuiz);
    document.getElementById("retryTimedQuizBtn")?.addEventListener("click", function () {
        document.getElementById("startTimedQuizBtn")?.click();
    });
    document.getElementById("reviewWrongAnswersBtn")?.addEventListener("click", function () {
        const wrongList = document.getElementById("quizWrongReviewList");
        if (!wrongList) return;
        wrongList.style.display = "block";
        wrongList.innerHTML = tqWrongItems.length
            ? "<strong>Missed Signs:</strong> " + tqWrongItems.join(", ")
            : "No wrong answers in this session!";
    });
    document.getElementById("backToLearningBtn")?.addEventListener("click", function () {
        document.getElementById("quizSummaryPanel").style.display = "none";
        document.getElementById("dailyGoalCard")?.scrollIntoView({ behavior: "smooth" });
    });

    // Track timed quiz answers from quizOptionsGrid
    document.getElementById("quizOptionsGrid")?.addEventListener("click", function (e) {
        if (!timedQuizActive) return;
        const btn = e.target.closest("button");
        if (!btn) return;
        setTimeout(function () {
            tqTotal += 1;
            if (btn.classList.contains("correct")) {
                tqCorrect += 1;
            } else {
                tqWrong += 1;
                tqWrongItems.push(btn.textContent.trim());
            }
        }, 300);
    });

    document.getElementById("quizActionReplayBtn")?.addEventListener("click", function () {
        const video = document.getElementById("quizVideoPlayer");
        if (video) {
            video.currentTime = 0;
            video.play().catch(function () {});
        }
    });

    document.getElementById("tryAgainBtn")?.addEventListener("click", function () {
        const optionsGrid = document.getElementById("quizOptionsGrid");
        if (optionsGrid) {
            optionsGrid.querySelectorAll(".quiz-option-btn").forEach(function (b) {
                b.disabled = false;
                b.classList.remove("correct", "incorrect", "wrong");
                if (b.dataset.word) b.textContent = b.dataset.word;
            });
        }
        const box = document.getElementById("nextQuestionBox");
        if (box) box.style.display = "none";
        const video = document.getElementById("quizVideoPlayer");
        if (video) {
            video.currentTime = 0;
            video.play().catch(function () {});
        }
    });

    document.getElementById("nextQuestionBtn")?.addEventListener("click", function () {
        const nextBox = document.getElementById("nextQuestionBox");
        if (nextBox) nextBox.style.display = "none";
        if (timedQuizActive && timedQuizRemaining <= 0) {
            finishTimedQuiz();
        } else {
            loadQuizQuestion();
        }
    });

    fetchDailyGoal();
    fetchQuizHistory();

    // =========================================================
    // CONVERSION HISTORY TIMELINE FEED
    // =========================================================
    const historySec = document.getElementById("history");
    const historyFeed = document.getElementById("historyTimelineFeed");
    const historyPagEl = document.getElementById("historyPagination");
    const historySearchEl = document.getElementById("historySearchInput");
    let allHistoryItems = [];
    let historyFilterMode = "all";
    let historyCurrentPage = 1;
    const HISTORY_PER_PAGE = 12;

    function getHistoryModeType(item) {
        const src = String(item.recognized_speech || "").toLowerCase();
        const lang = String(item.language || "").toLowerCase();
        if (src.includes("[isl video]")) return "video";
        if (src.includes("live sign") || lang.includes("isl ->")) return "camera";
        return "speech";
    }

    function getDateGroupLabel(dateStr) {
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return "Earlier";
        const now = new Date();
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const itemDay = new Date(d.getFullYear(), d.getMonth(), d.getDate());
        const diffDays = Math.round((today - itemDay) / 86400000);
        if (diffDays === 0) return "Today";
        if (diffDays === 1) return "Yesterday";
        return "Earlier";
    }

    function renderHistoryTimeline() {
        if (!historyFeed) return;
        const q = (historySearchEl?.value || "").trim().toLowerCase();

        const islCount = allHistoryItems.filter(function (it) {
            return getHistoryModeType(it) !== "speech";
        }).length;
        const todayCount = allHistoryItems.filter(function (it) {
            return getDateGroupLabel(it.created_at) === "Today";
        }).length;

        const totEl = document.getElementById("historyTotalCount");
        const islEl = document.getElementById("historyIslToTextCount");
        const todEl = document.getElementById("historyTodayCount");
        if (totEl) totEl.textContent = String(allHistoryItems.length);
        if (islEl) islEl.textContent = String(islCount);
        if (todEl) todEl.textContent = String(todayCount);

        const filtered = allHistoryItems.filter(function (it) {
            const mode = getHistoryModeType(it);
            if (historyFilterMode !== "all" && mode !== historyFilterMode) return false;
            if (q) {
                const hay = (it.converted_result + " " + it.recognized_speech + " " + it.language).toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });

        const totalPages = Math.max(1, Math.ceil(filtered.length / HISTORY_PER_PAGE));
        if (historyCurrentPage > totalPages) historyCurrentPage = totalPages;
        const start = (historyCurrentPage - 1) * HISTORY_PER_PAGE;
        const pageItems = filtered.slice(start, start + HISTORY_PER_PAGE);

        if (!pageItems.length) {
            historyFeed.innerHTML = '<div class="empty-state">No matching conversion history found.</div>';
            if (historyPagEl) historyPagEl.innerHTML = "";
            return;
        }

        const groups = { Today: [], Yesterday: [], Earlier: [] };
        pageItems.forEach(function (it) {
            groups[getDateGroupLabel(it.created_at)].push(it);
        });

        historyFeed.innerHTML = "";
        ["Today", "Yesterday", "Earlier"].forEach(function (groupName) {
            if (!groups[groupName].length) return;
            const grpDiv = document.createElement("div");
            grpDiv.className = "history-timeline-group";
            const h = document.createElement("div");
            h.className = "history-timeline-heading";
            h.textContent = groupName;
            grpDiv.appendChild(h);

            groups[groupName].forEach(function (it) {
                const mode = getHistoryModeType(it);
                const card = document.createElement("div");
                card.className = "history-card" + (mode === "video" ? " history-card--video" : (mode === "camera" ? " history-card--camera" : ""));
                const dirLabel = mode === "video" ? "Video → Text" : (mode === "camera" ? "Camera → Text" : "Speech → ISL");
                const cleanSource = String(it.recognized_speech || "").replace(/^\[(?:ISL Video|ISL Camera|browser_cam)\]\s*/i, "");

                const left = document.createElement("div");
                left.className = "history-card__content";
                left.innerHTML = `<div style="display:flex;align-items:center;gap:8px;margin-bottom:4px;">
                    <span class="history-card__badge">${dirLabel}</span>
                    <span class="history-card__meta">${it.created_at || ""}</span>
                </div>
                <div class="history-card__result">${it.converted_result || ""}</div>
                <div class="history-card__meta">${cleanSource}</div>`;

                const actions = document.createElement("div");
                actions.className = "history-card-actions";

                const speakBtn = document.createElement("button");
                speakBtn.type = "button";
                speakBtn.className = "btn";
                speakBtn.title = "Speak";
                speakBtn.textContent = "🔊";
                speakBtn.addEventListener("click", function () {
                    if (typeof speakInBrowser === "function") speakInBrowser(it.converted_result || "");
                });

                const delBtn = document.createElement("button");
                delBtn.type = "button";
                delBtn.className = "btn delete-history-btn";
                delBtn.title = "Delete";
                delBtn.textContent = "🗑";
                delBtn.dataset.historyDelete = String(it.id);
                delBtn.addEventListener("click", async function () {
                    delBtn.disabled = true;
                    try {
                        const resp = await fetch(`/dashboard/history/${it.id}/delete/`, {
                            method: "POST",
                            headers: {
                                "X-CSRFToken": getCookie("csrftoken"),
                                "X-Requested-With": "XMLHttpRequest",
                            },
                            credentials: "same-origin",
                        });
                        if (!resp.ok) throw new Error("Delete failed (" + resp.status + ")");
                        allHistoryItems = allHistoryItems.filter(function (x) { return x.id !== it.id; });
                        renderHistoryTimeline();
                    } catch (err) {
                        console.error("History delete error:", err);
                        alert(err.message || "Could not delete history item.");
                        delBtn.disabled = false;
                    }
                });

                actions.appendChild(speakBtn);
                actions.appendChild(delBtn);
                card.appendChild(left);
                card.appendChild(actions);
                grpDiv.appendChild(card);
            });
            historyFeed.appendChild(grpDiv);
        });

        if (historyPagEl) {
            historyPagEl.innerHTML = "";
            if (totalPages > 1) {
                const prev = document.createElement("button");
                prev.type = "button";
                prev.className = "btn";
                prev.textContent = "← Prev";
                prev.disabled = historyCurrentPage <= 1;
                prev.addEventListener("click", function () { historyCurrentPage -= 1; renderHistoryTimeline(); });

                const info = document.createElement("span");
                info.style.fontSize = "12.5px";
                info.textContent = `Page ${historyCurrentPage} of ${totalPages}`;

                const next = document.createElement("button");
                next.type = "button";
                next.className = "btn";
                next.textContent = "Next →";
                next.disabled = historyCurrentPage >= totalPages;
                next.addEventListener("click", function () { historyCurrentPage += 1; renderHistoryTimeline(); });

                historyPagEl.appendChild(prev);
                historyPagEl.appendChild(info);
                historyPagEl.appendChild(next);
            }
        }
    }

    async function loadHistoryTimeline() {
        const url = historySec?.dataset.historyUrl;
        if (!url) return;
        try {
            const resp = await fetch(url, { credentials: "same-origin" });
            const data = await resp.json();
            if (resp.ok && data.success) {
                allHistoryItems = data.history || [];
                renderHistoryTimeline();
            }
        } catch (e) {}
    }

    document.querySelectorAll("#historyFilterPills .history-pill-btn").forEach(function (btn) {
        btn.addEventListener("click", function () {
            document.querySelectorAll("#historyFilterPills .history-pill-btn").forEach(function (b) { b.classList.remove("active"); });
            btn.classList.add("active");
            historyFilterMode = btn.dataset.historyFilter || "all";
            historyCurrentPage = 1;
            renderHistoryTimeline();
        });
    });

    historySearchEl?.addEventListener("input", function () {
        historyCurrentPage = 1;
        renderHistoryTimeline();
    });

    document.getElementById("historyExportCsvBtn")?.addEventListener("click", function () {
        const rows = [["Date", "Source", "Language", "Result"]];
        allHistoryItems.forEach(function (it) {
            rows.push([
                `"${String(it.created_at || "").replace(/"/g, '""')}"`,
                `"${String(it.recognized_speech || "").replace(/"/g, '""')}"`,
                `"${String(it.language || "").replace(/"/g, '""')}"`,
                `"${String(it.converted_result || "").replace(/"/g, '""')}"`,
            ]);
        });
        const blob = new Blob([rows.map(function (r) { return r.join(","); }).join("\n")], { type: "text/csv;charset=utf-8;" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = "conversion_history.csv";
        a.click();
    });

    document.getElementById("tryAnotherVideoBtn")?.addEventListener("click", function () {
        islCurrentUploadResult = null;
        if (islVideoInput) islVideoInput.value = "";
        const previewEl = document.getElementById("islUploadPreview");
        if (previewEl) {
            previewEl.pause();
            previewEl.removeAttribute("src");
            previewEl.load();
            previewEl.style.display = "none";
        }
        if (islUploadStatus) islUploadStatus.textContent = "Select a video file to run offline MediaPipe + LSTM prediction.";
        if (islUploadResult) islUploadResult.textContent = "Uploaded video predictions will appear here...";
        if (islUploadFrames) islUploadFrames.textContent = "";
        const gateBadge = document.getElementById("islUploadGateBadge");
        const confBar = document.getElementById("islUploadConfidenceBar");
        if (gateBadge) { gateBadge.className = "isl-rec-badge idle"; gateBadge.textContent = "Pending"; }
        if (confBar) confBar.style.width = "0%";
        if (islSpeakUploadBtn) islSpeakUploadBtn.disabled = true;
        if (islDownloadResultBtn) islDownloadResultBtn.disabled = true;
        if (islVideoInput) islVideoInput.click();
    });

    loadHistoryTimeline();

    // =========================================================
    // SPEECH & TEXT TO ISL DICTIONARY EXPLORER (30 PER PAGE)
    // =========================================================
    const signIndexGrid = document.getElementById("signIndexGrid");
    const signIndexAlphaBar = document.getElementById("signIndexAlphaBar");
    const signIndexSearch = document.getElementById("signIndexSearchInput");
    const signIndexCount = document.getElementById("signIndexResultCount");
    const signIndexPag = document.getElementById("signIndexPagination");
    const signIndexWords = Array.from(document.querySelectorAll("#signIndexSourceList [data-word]"))
        .map(function (el) { return el.dataset.word || ""; })
        .filter(Boolean);

    let signAlphaFilter = "all";
    let signCatFilter = "all";
    let signPage = 1;
    const SIGNS_PER_PAGE = 30;

    if (signIndexAlphaBar && signIndexWords.length) {
        const alphas = ["all", "0-9"].concat("ABCDEFGHIJKLMNOPQRSTUVWXYZ".split(""));
        alphas.forEach(function (ch) {
            const b = document.createElement("button");
            b.type = "button";
            b.className = "sign-alpha-btn" + (ch === "all" ? " is-active" : "");
            b.textContent = ch === "all" ? "All" : ch;
            b.dataset.alpha = ch;
            b.addEventListener("click", function () {
                signIndexAlphaBar.querySelectorAll(".sign-alpha-btn").forEach(function (x) { x.classList.remove("is-active"); });
                b.classList.add("is-active");
                signAlphaFilter = ch;
                signPage = 1;
                renderSignIndexGrid();
            });
            signIndexAlphaBar.appendChild(b);
        });
    }

    function matchesSignCat(word, cat) {
        if (cat === "all") return true;
        const w = word.toLowerCase();
        if (cat === "numbers") return /^\d/.test(w) || /^(zero|one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand)/.test(w);
        if (cat === "academic") return w.length >= 9 || /(law|court|act|section|science|math|history|biology|physics|chemistry|exam|school|college|legal)/.test(w);
        return w.length < 9 && !/^\d/.test(w);
    }

    function renderSignIndexGrid() {
        if (!signIndexGrid) return;
        const q = (signIndexSearch?.value || "").trim().toLowerCase();
        const filtered = signIndexWords.filter(function (w) {
            if (q && !w.toLowerCase().includes(q)) return false;
            if (!matchesSignCat(w, signCatFilter)) return false;
            if (signAlphaFilter === "0-9") return /^\d/.test(w);
            if (signAlphaFilter !== "all") return w.toUpperCase().startsWith(signAlphaFilter);
            return true;
        });

        const totalPages = Math.max(1, Math.ceil(filtered.length / SIGNS_PER_PAGE));
        if (signPage > totalPages) signPage = totalPages;
        const start = (signPage - 1) * SIGNS_PER_PAGE;
        const pageItems = filtered.slice(start, start + SIGNS_PER_PAGE);

        if (signIndexCount) signIndexCount.textContent = `${filtered.length} signs`;

        signIndexGrid.innerHTML = "";
        if (!pageItems.length) {
            signIndexGrid.innerHTML = '<div style="grid-column:1/-1;color:var(--text-secondary);">No matching signs found.</div>';
        } else {
            pageItems.forEach(function (word) {
                const btn = document.createElement("button");
                btn.type = "button";
                btn.className = "sign-tile quick-sign-preview";
                btn.dataset.word = word;
                btn.innerHTML = `<span>${word}</span><span style="font-size:12px;color:#7c3aed;">▶</span>`;
                btn.addEventListener("click", function () {
                    const input = document.getElementById("manualTextInput");
                    if (input) input.value = word;
                    document.getElementById("convertTextBtn")?.click();
                });
                signIndexGrid.appendChild(btn);
            });
        }

        if (signIndexPag) {
            signIndexPag.innerHTML = "";
            if (totalPages > 1) {
                const prev = document.createElement("button");
                prev.type = "button";
                prev.className = "btn";
                prev.textContent = "← Previous";
                prev.disabled = signPage <= 1;
                prev.addEventListener("click", function () { signPage -= 1; renderSignIndexGrid(); });

                const info = document.createElement("span");
                info.style.fontSize = "12.5px";
                info.textContent = `Page ${signPage} of ${totalPages}`;

                const next = document.createElement("button");
                next.type = "button";
                next.className = "btn";
                next.textContent = "Next →";
                next.disabled = signPage >= totalPages;
                next.addEventListener("click", function () { signPage += 1; renderSignIndexGrid(); });

                signIndexPag.appendChild(prev);
                signIndexPag.appendChild(info);
                signIndexPag.appendChild(next);
            }
        }
    }

    document.querySelectorAll("#signIndexCatPills .history-pill-btn").forEach(function (btn) {
        btn.addEventListener("click", function () {
            document.querySelectorAll("#signIndexCatPills .history-pill-btn").forEach(function (b) { b.classList.remove("active"); });
            btn.classList.add("active");
            signCatFilter = btn.dataset.signCat || "all";
            signPage = 1;
            renderSignIndexGrid();
        });
    });

    signIndexSearch?.addEventListener("input", function () {
        signPage = 1;
        renderSignIndexGrid();
    });

    if (signIndexWords.length) renderSignIndexGrid();

});