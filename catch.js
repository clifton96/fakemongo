const supabaseClient = window.supabase.createClient(
    "https://naivaoivkmjhydtshusp.supabase.co",
    "sb_publishable_qFbI-2YoCE6TcW-Gjp-qNA_O3y_uvfT"
);

const params = new URLSearchParams(window.location.search);
const trainerId = Number(params.get("trainerId") || sessionStorage.getItem("trainerId"));
const spawnId = Number(params.get("spawnId"));
const encounterPokemonName = params.get("pokemonName") || "";
const encounterSprite = params.get("sprite") || "";
const pokemonSprite = document.getElementById("pokemon-sprite");
const catchTitle = document.getElementById("catch-title");
const catchStatus = document.getElementById("catch-status");
const pokeballButton = document.getElementById("pokeball-button");
const backToMap = document.getElementById("back-to-map");
let pokemonName = "";
let alreadyCaught = false;

function showStatus(message, isError) {
    catchStatus.textContent = message;
    catchStatus.classList.toggle("error", Boolean(isError));
}

function displayName(name) {
    return name.charAt(0).toUpperCase() + name.slice(1);
}

function loadPokemon() {
    if (!Number.isSafeInteger(trainerId) || trainerId < 1
        || !encounterPokemonName || !encounterSprite) {
        showStatus("This Pokemon encounter is missing its trainer or Pokemon.", true);
        return;
    }

    sessionStorage.setItem("trainerId", String(trainerId));
    pokemonName = encounterPokemonName;
    pokemonSprite.src = encounterSprite;
    pokemonSprite.alt = displayName(pokemonName);
    pokemonSprite.hidden = false;
    catchTitle.textContent = `A wild ${displayName(pokemonName)} appeared!`;
    showStatus("Tap the Pokeball to catch it.", false);
    pokeballButton.disabled = false;
}

async function catchPokemon() {
    if (!pokemonName || alreadyCaught) return;
    pokeballButton.disabled = true;
    showStatus("Throwing Pokeball...", false);

    try {
        const { error } = await supabaseClient
            .from("pokemon")
            .insert({
                trainer_rowid: trainerId,
                pokemon_name: pokemonName
            });
        if (error) {
            console.error("Supabase error saving caught Pokemon:", error);
            showStatus(`Could not save Pokemon: ${error.message}`, true);
            pokeballButton.disabled = false;
            return;
        }

        alreadyCaught = true;
        if (Number.isSafeInteger(spawnId) && spawnId > 0) {
            try {
                const { error: deleteError } = await supabaseClient
                    .from("map")
                    .delete()
                    .eq("rowid", spawnId);
                if (deleteError) {
                    console.warn("Caught Pokemon was saved, but its spawn could not be removed:", deleteError);
                }
            } catch (deleteError) {
                console.warn("Caught Pokemon was saved, but its spawn could not be removed:", deleteError);
            }
        }

        showStatus(`${displayName(pokemonName)} was caught!`, false);
        backToMap.href = `map.html?trainerId=${encodeURIComponent(trainerId)}`;
        backToMap.hidden = false;
    } catch (error) {
        console.error("Could not catch Pokemon:", error);
        showStatus(`Could not catch Pokemon: ${error.message}`, true);
        pokeballButton.disabled = false;
    }
}

pokeballButton.addEventListener("click", catchPokemon);
loadPokemon();
