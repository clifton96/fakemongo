const supabaseClient = window.supabase.createClient(
    "https://naivaoivkmjhydtshusp.supabase.co",
    "sb_publishable_qFbI-2YoCE6TcW-Gjp-qNA_O3y_uvfT"
);

const params = new URLSearchParams(window.location.search);
const trainerId = Number(params.get("trainerId"));
const SPAWN_INTERVAL_MS = 15000;
const SPAWN_BATCH_SIZE = 3;
const SPAWN_LIFETIME_MS = 60000;
const SPAWN_SYNC_INTERVAL_MS = 3000;
const EXPIRED_CLEANUP_INTERVAL_MS = 15000;
if (Number.isSafeInteger(trainerId) && trainerId > 0) {
    sessionStorage.setItem("trainerId", String(trainerId));
}
let currentTrainer = null;
let marker = null;
let lastSavedLocation = null;
let lastLocationSavedAt = 0;
let currentLocation = null;
let spawnTimer = null;
let spawnSyncTimer = null;
let spawnSyncInProgress = false;
let lastExpiredCleanupAt = 0;
let sharedSpawnIds = new Set();
const pokemonMarkers = new Map();
const pendingPokemonIds = new Set();
const failedPokemonIds = new Set();
const pokemonSpriteRequests = new Map();
let pokemonListLoadInProgress = false;

const map = L.map("map", {
    zoomControl: false,
    touchZoom: false,
    scrollWheelZoom: false,
    doubleClickZoom: false,
    boxZoom: false,
    keyboard: false
}).setView([0, 0], 2);

const tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
});
tiles.once("load", () => {
    document.getElementById("loading-screen").hidden = true;
});
tiles.addTo(map);

function setPokemonSidebarOpen(isOpen) {
    const sidebar = document.getElementById("pokemon-sidebar");
    const toggle = document.getElementById("pokemon-sidebar-toggle");
    sidebar.classList.toggle("open", isOpen);
    sidebar.setAttribute("aria-hidden", String(!isOpen));
    sidebar.inert = !isOpen;
    document.getElementById("pokemon-sidebar-backdrop").hidden = !isOpen;
    toggle.setAttribute("aria-expanded", String(isOpen));
    toggle.setAttribute("aria-label", isOpen ? "Close Pokémon collection" : "Open Pokémon collection");
}

document.getElementById("pokemon-sidebar-toggle").addEventListener("click", () => {
    const isOpen = document.getElementById("pokemon-sidebar-toggle").getAttribute("aria-expanded") !== "true";
    setPokemonSidebarOpen(isOpen);
    if (isOpen) void loadTrainerPokemon();
});
document.getElementById("pokemon-sidebar-backdrop").addEventListener("click", () => {
    setPokemonSidebarOpen(false);
});
document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") setPokemonSidebarOpen(false);
});
document.getElementById("logout-button").addEventListener("click", () => {
    sessionStorage.removeItem("trainerId");
    window.location.href = "index.html";
});

function displayPokemonName(name) {
    return name.split("-")
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(" ");
}

async function loadTrainerPokemon() {
    if (pokemonListLoadInProgress) return;
    pokemonListLoadInProgress = true;

    const countElement = document.getElementById("pokemon-count");
    const listElement = document.getElementById("pokemon-list");
    listElement.replaceChildren();

    if (!Number.isSafeInteger(trainerId) || trainerId < 1) {
        countElement.textContent = "Choose a trainer save to view caught Pokémon.";
        pokemonListLoadInProgress = false;
        return;
    }

    countElement.textContent = "Loading your Pokémon...";
    try {
        const pageSize = 500;
        const catches = [];
        let offset = 0;
        let totalCount = 0;

        while (true) {
            const { data, error, count } = await supabaseClient
                .from("pokemon")
                .select("rowid, pokemon_name", { count: "exact" })
                .eq("trainer_rowid", trainerId)
                .order("rowid", { ascending: false })
                .range(offset, offset + pageSize - 1);
            if (error) throw error;

            const page = data || [];
            if (offset === 0) totalCount = count ?? page.length;
            catches.push(...page);
            if (page.length < pageSize) break;
            offset += pageSize;
        }

        countElement.textContent = `Caught Pokémon: ${totalCount}`;
        if (catches.length === 0) {
            const emptyMessage = document.createElement("li");
            emptyMessage.textContent = "No Pokémon caught yet.";
            listElement.appendChild(emptyMessage);
            return;
        }

        catches.forEach((caughtPokemon) => {
            const item = document.createElement("li");
            const image = document.createElement("img");
            const name = document.createElement("span");
            name.textContent = displayPokemonName(caughtPokemon.pokemon_name);
            image.alt = "";
            image.hidden = true;
            item.append(image, name);
            listElement.appendChild(item);

            getPokemonSprite(caughtPokemon.pokemon_name)
                .then((sprite) => {
                    image.src = sprite;
                    image.hidden = false;
                })
                .catch((error) => {
                    console.error("Could not load caught Pokémon sprite:", caughtPokemon.pokemon_name, error);
                });
        });
    } catch (error) {
        console.error("Supabase error loading caught Pokémon:", error);
        countElement.textContent = `Could not load Pokémon: ${error.message}`;
    } finally {
        pokemonListLoadInProgress = false;
    }
}

function randomPointNearPlayer([latitude, longitude]) {
    const earthRadius = 6371000;
    const distance = 10 + Math.random() * 30;
    const bearing = Math.random() * 2 * Math.PI;
    const angularDistance = distance / earthRadius;
    const latitude1 = latitude * Math.PI / 180;
    const longitude1 = longitude * Math.PI / 180;

    const latitude2 = Math.asin(
        Math.sin(latitude1) * Math.cos(angularDistance)
        + Math.cos(latitude1) * Math.sin(angularDistance) * Math.cos(bearing)
    );
    const longitude2 = longitude1 + Math.atan2(
        Math.sin(bearing) * Math.sin(angularDistance) * Math.cos(latitude1),
        Math.cos(angularDistance) - Math.sin(latitude1) * Math.sin(latitude2)
    );

    return [
        latitude2 * 180 / Math.PI,
        ((longitude2 * 180 / Math.PI + 540) % 360) - 180
    ];
}

async function removeExpiredPokemon() {
    try {
        const { data, error } = await supabaseClient
            .from("map")
            .delete()
            .lte("despawn_time", new Date().toISOString())
            .select("rowid, pokemon_name");
        if (error) {
            console.error("Supabase error removing expired Pokémon:", error);
            return;
        }

        (data || []).forEach((pokemon) => {
            console.log("Despawned expired Pokémon on load:", pokemon.pokemon_name, pokemon.rowid);
        });
    } catch (error) {
        console.error("Supabase error removing expired Pokémon:", error);
    }
}

function getPokemonSprite(pokemonName) {
    if (!pokemonSpriteRequests.has(pokemonName)) {
        const request = fetch(`https://pokeapi.co/api/v2/pokemon/${encodeURIComponent(pokemonName)}`)
            .then((response) => {
                if (!response.ok) throw new Error(`PokéAPI returned HTTP ${response.status}.`);
                return response.json();
            })
            .then((pokemon) => {
                const sprite = pokemon.sprites && pokemon.sprites.front_default;
                if (!sprite) throw new Error(`No front sprite found for ${pokemonName}.`);
                return sprite;
            });
        pokemonSpriteRequests.set(pokemonName, request);
        request.catch(() => pokemonSpriteRequests.delete(pokemonName));
    }

    return pokemonSpriteRequests.get(pokemonName);
}

function showPokemonMarker(spawn, sprite, isNewSpawn) {
    const rowId = String(spawn.rowid);
    if (pokemonMarkers.has(rowId)) return;

    const despawnAt = Date.parse(spawn.despawn_time);
    const latitude = Number(spawn.latitude);
    const longitude = Number(spawn.longitude);
    if (
        !Number.isFinite(despawnAt)
        || despawnAt <= Date.now()
        || !Number.isFinite(latitude)
        || !Number.isFinite(longitude)
    ) {
        return;
    }

    const pokemonMarker = L.marker([latitude, longitude], {
        icon: L.icon({
            iconUrl: sprite,
            iconSize: [72, 72],
            iconAnchor: [36, 36],
            className: "pokemon-spawn-icon"
        })
    }).addTo(map);
    const name = spawn.pokemon_name.charAt(0).toUpperCase() + spawn.pokemon_name.slice(1);
    pokemonMarker.bindTooltip(name);
    pokemonMarker.on("click", () => {
        const catchParams = new URLSearchParams({
            trainerId: String(trainerId),
            spawnId: rowId,
            pokemonName: spawn.pokemon_name,
            sprite
        });
        window.location.href = `catch.html?${catchParams.toString()}`;
    });

    const timeoutId = window.setTimeout(async () => {
        map.removeLayer(pokemonMarker);
        pokemonMarkers.delete(rowId);
        try {
            const { data, error } = await supabaseClient
                .from("map")
                .delete()
                .eq("rowid", rowId)
                .select("rowid");
            if (error) {
                console.error("Supabase error deleting despawned Pokémon:", error);
            } else if (data && data.length) {
                console.log("Despawned Pokémon:", name, rowId);
            }
        } catch (error) {
            console.error("Supabase error deleting despawned Pokémon:", error);
        }
    }, Math.max(0, despawnAt - Date.now()));

    pokemonMarkers.set(rowId, { marker: pokemonMarker, timeoutId, despawnAt });
    if (isNewSpawn) {
        console.log("Spawned Pokémon:", name, rowId);
    } else {
        console.log("Loaded shared Pokémon spawn:", name, rowId);
    }
}

async function syncPokemonSpawns() {
    if (spawnSyncInProgress) return;
    spawnSyncInProgress = true;

    try {
        if (Date.now() - lastExpiredCleanupAt >= EXPIRED_CLEANUP_INTERVAL_MS) {
            lastExpiredCleanupAt = Date.now();
            await removeExpiredPokemon();
        }

        const { data, error } = await supabaseClient
            .from("map")
            .select("rowid, latitude, longitude, pokemon_name, despawn_time")
            .gt("despawn_time", new Date().toISOString());
        if (error) {
            console.error("Supabase error loading shared Pokémon:", error);
            return;
        }

        const spawns = data || [];
        sharedSpawnIds = new Set(spawns.map((spawn) => String(spawn.rowid)));

        for (const [rowId, entry] of pokemonMarkers) {
            if (!sharedSpawnIds.has(rowId)) {
                map.removeLayer(entry.marker);
                if (Date.now() < entry.despawnAt) {
                    window.clearTimeout(entry.timeoutId);
                }
                pokemonMarkers.delete(rowId);
            }
        }

        await Promise.all(spawns.map(async (spawn) => {
            const rowId = String(spawn.rowid);
            if (
                pokemonMarkers.has(rowId)
                || pendingPokemonIds.has(rowId)
                || failedPokemonIds.has(rowId)
            ) {
                return;
            }

            pendingPokemonIds.add(rowId);
            try {
                const sprite = await getPokemonSprite(spawn.pokemon_name);
                if (sharedSpawnIds.has(rowId)) showPokemonMarker(spawn, sprite, false);
            } catch (error) {
                failedPokemonIds.add(rowId);
                console.error("Could not load shared Pokémon sprite:", spawn.pokemon_name, error);
            } finally {
                pendingPokemonIds.delete(rowId);
            }
        }));

        for (const rowId of failedPokemonIds) {
            if (!sharedSpawnIds.has(rowId)) failedPokemonIds.delete(rowId);
        }
    } catch (error) {
        console.error("Could not sync shared Pokémon:", error);
    } finally {
        spawnSyncInProgress = false;
    }
}

async function spawnPokemon() {
    if (!currentLocation) return;

    try {
        const pokemonId = Math.floor(Math.random() * 151) + 1;
        const response = await fetch(`https://pokeapi.co/api/v2/pokemon/${pokemonId}`);
        if (!response.ok) throw new Error(`PokéAPI returned HTTP ${response.status}.`);
        const pokemon = await response.json();
        const sprite = pokemon.sprites && pokemon.sprites.front_default;
        if (!sprite) throw new Error(`No front sprite found for Pokémon ${pokemonId}.`);

        const spawnLocation = randomPointNearPlayer(currentLocation);
        const despawnAt = Date.now() + SPAWN_LIFETIME_MS;
        const { data, error } = await supabaseClient
            .from("map")
            .insert({
                latitude: spawnLocation[0],
                longitude: spawnLocation[1],
                pokemon_name: pokemon.name,
                despawn_time: new Date(despawnAt).toISOString()
            })
            .select("rowid")
            .single();
        if (error) {
            console.error("Supabase error saving Pokémon spawn:", error);
            return;
        }

        const spawn = {
            rowid: data.rowid,
            latitude: spawnLocation[0],
            longitude: spawnLocation[1],
            pokemon_name: pokemon.name,
            despawn_time: new Date(despawnAt).toISOString()
        };
        showPokemonMarker(spawn, sprite, true);
    } catch (error) {
        console.error("Could not spawn Pokémon:", error);
    }
}

function startSpawnSync() {
    if (spawnSyncTimer !== null) return;
    void syncPokemonSpawns();
    spawnSyncTimer = window.setInterval(() => {
        void syncPokemonSpawns();
    }, SPAWN_SYNC_INTERVAL_MS);
}

function spawnWave() {
    for (let i = 0; i < SPAWN_BATCH_SIZE; i++) {
        void spawnPokemon();
    }
}

function startSpawnTimer() {
    if (spawnTimer !== null) return;
    spawnWave();
    spawnTimer = window.setInterval(spawnWave, SPAWN_INTERVAL_MS);
}

function setTrainerStatus(message) {
    console.log(message);
}

async function loadTrainer() {
    if (!Number.isSafeInteger(trainerId) || trainerId < 1) {
        setTrainerStatus("Return to the start screen and choose a save.");
        document.getElementById("trainer-name").textContent = "No trainer selected";
        return;
    }

    try {
        const { data: trainer, error: trainerError } = await supabaseClient
            .from("trainer")
            .select("rowid, trainername, latitude, longitude")
            .eq("rowid", trainerId)
            .single();
        if (trainerError) throw trainerError;
        currentTrainer = trainer;
        document.getElementById("trainer-name").textContent = trainer.trainername || `Trainer #${trainer.rowid}`;

        if (Number.isFinite(trainer.latitude) && Number.isFinite(trainer.longitude)) {
            const savedLocation = [trainer.latitude, trainer.longitude];
            map.setView(savedLocation, 19);
            marker = L.marker(savedLocation).addTo(map);
            lastSavedLocation = savedLocation;
        }

        setTrainerStatus("Finding your location...");
        loadCurrentLocation();
    } catch (error) {
        console.error("Supabase error loading trainer:", error);
        document.getElementById("trainer-name").textContent = "Trainer unavailable";
        setTrainerStatus(error.message);
    }
}

function loadCurrentLocation() {
    if (!("geolocation" in navigator)) {
        setTrainerStatus("Location is unavailable on this device.");
        return;
    }

    navigator.geolocation.watchPosition(
        ({ coords }) => {
            const location = [coords.latitude, coords.longitude];
            const firstLocationFix = currentLocation === null;
            currentLocation = location;
            map.setView(location, 19);
            if (marker) marker.setLatLng(location);
            else marker = L.marker(location).addTo(map);
            localStorage.setItem("lastLocation", JSON.stringify(location));
            setTrainerStatus("Location updated.");
            saveLocation(location);
            if (firstLocationFix) startSpawnTimer();
        },
        (error) => setTrainerStatus(`Could not get your location: ${error.message}`),
        { enableHighAccuracy: true, maximumAge: 0 }
    );
}

async function saveLocation(location) {
    if (!currentTrainer) return;
    const moved = !lastSavedLocation
        || Math.abs(location[0] - lastSavedLocation[0]) > 0.0002
        || Math.abs(location[1] - lastSavedLocation[1]) > 0.0002;
    if (!moved || Date.now() - lastLocationSavedAt < 5000) return;

    const { error } = await supabaseClient
        .from("trainer")
        .update({ latitude: location[0], longitude: location[1] })
        .eq("rowid", currentTrainer.rowid);
    if (error) {
        console.error("Supabase error saving trainer location:", error);
        setTrainerStatus(`Could not save location: ${error.message}`);
        return;
    }

    lastSavedLocation = location;
    lastLocationSavedAt = Date.now();
}

startSpawnSync();
loadTrainer();
