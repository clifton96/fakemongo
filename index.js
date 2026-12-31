const supabaseClient = window.supabase.createClient(
    "https://naivaoivkmjhydtshusp.supabase.co",
    "sb_publishable_qFbI-2YoCE6TcW-Gjp-qNA_O3y_uvfT"
);

const pageMessage = document.getElementById("page-message");
const newGameModal = document.getElementById("new-game-modal");
const continueModal = document.getElementById("continue-modal");
const savesMessage = document.getElementById("saves-message");
const savesList = document.getElementById("saves-list");

function setMessage(element, message, type) {
    element.textContent = message;
    element.className = `message${type ? ` ${type}` : ""}`;
}

function closeModals() {
    newGameModal.hidden = true;
    continueModal.hidden = true;
}

function openMap(trainerId) {
    window.location.href = `map.html?trainerId=${encodeURIComponent(trainerId)}`;
}

function getCurrentCoordinates() {
    return new Promise((resolve, reject) => {
        if (!navigator.geolocation) {
            reject(new Error("This browser does not support location access."));
            return;
        }

        navigator.geolocation.getCurrentPosition(
            ({ coords }) => {
                const { latitude, longitude } = coords;
                if (
                    !Number.isFinite(latitude)
                    || !Number.isFinite(longitude)
                    || latitude < -90
                    || latitude > 90
                    || longitude < -180
                    || longitude > 180
                ) {
                    reject(new Error("The browser returned invalid coordinates."));
                    return;
                }
                resolve({ latitude, longitude });
            },
            (error) => {
                const messages = {
                    1: "Allow location access to create a save.",
                    2: "Your current location is unavailable.",
                    3: "Getting your location timed out. Try again."
                };
                reject(new Error(messages[error.code] || error.message));
            },
            { enableHighAccuracy: true, maximumAge: 30000, timeout: 15000 }
        );
    });
}

function renderSave(save) {
    const slot = document.createElement("article");
    slot.className = "slot";

    const info = document.createElement("div");
    const name = document.createElement("p");
    name.className = "slot-name";
    name.textContent = save.trainername || `Trainer save #${save.rowid}`;
    const details = document.createElement("p");
    details.className = "slot-detail";
    details.textContent = Number.isFinite(save.latitude) && Number.isFinite(save.longitude)
        ? `Location: ${save.latitude.toFixed(4)}, ${save.longitude.toFixed(4)}`
        : "Location not saved yet";
    info.append(name, details);

    const actions = document.createElement("div");
    actions.className = "slot-actions";
    const playButton = document.createElement("button");
    playButton.className = "slot-button";
    playButton.type = "button";
    playButton.textContent = "Play";
    playButton.addEventListener("click", () => openMap(save.rowid));

    const deleteButton = document.createElement("button");
    deleteButton.className = "slot-button delete";
    deleteButton.type = "button";
    deleteButton.textContent = "Delete";
    deleteButton.addEventListener("click", () => deleteSave(save, deleteButton));
    actions.append(playButton, deleteButton);
    slot.append(info, actions);
    return slot;
}

async function loadSaves() {
    savesMessage.textContent = "Loading saves...";
    savesList.replaceChildren();

    try {
        const { data, error } = await supabaseClient
            .from("trainer")
            .select("rowid, trainername, latitude, longitude")
            .order("rowid", { ascending: false });
        if (error) throw error;

        if (!data.length) {
            setMessage(savesMessage, "No saves found. Start a new game.", "");
            return;
        }

        setMessage(savesMessage, `${data.length} save${data.length === 1 ? "" : "s"} found.`, "");
        data.forEach((save) => savesList.append(renderSave(save)));
    } catch (error) {
        setMessage(savesMessage, `Could not load saves: ${error.message}`, "error");
    }
}

async function deleteSave(save, button) {
    if (!window.confirm(`Delete the save for ${save.trainername || "this trainer"}?`)) return;
    button.disabled = true;
    try {
        const { data, error } = await supabaseClient
            .from("trainer")
            .delete()
            .eq("rowid", save.rowid)
            .select("rowid");
        if (error) throw error;
        if (!data.length) throw new Error("Save was not found or could not be deleted.");
        await loadSaves();
    } catch (error) {
        setMessage(savesMessage, `Could not delete save: ${error.message}`, "error");
        button.disabled = false;
    }
}

document.getElementById("new-game-button").addEventListener("click", () => {
    pageMessage.textContent = "";
    newGameModal.hidden = false;
    document.getElementById("trainer-name").focus();
});

document.getElementById("continue-button").addEventListener("click", () => {
    pageMessage.textContent = "";
    continueModal.hidden = false;
    loadSaves();
});

document.querySelectorAll("[data-close-modal]").forEach((button) => {
    button.addEventListener("click", closeModals);
});

document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeModals();
});

document.getElementById("new-game-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = document.getElementById("create-game-button");
    const trainername = form.elements.trainername.value.trim();
    if (!trainername) {
        setMessage(document.getElementById("new-game-message"), "Enter a trainer name.", "error");
        return;
    }

    button.disabled = true;
    const message = document.getElementById("new-game-message");
    setMessage(message, "Getting your location...", "");
    try {
        const coordinates = await getCurrentCoordinates();
        setMessage(message, "Creating save...", "");
        const { data, error } = await supabaseClient
            .from("trainer")
            .insert({ trainername, ...coordinates })
            .select("rowid")
            .single();
        if (error) throw error;
        openMap(data.rowid);
    } catch (error) {
        setMessage(message, `Could not create save: ${error.message}`, "error");
    } finally {
        button.disabled = false;
    }
});
