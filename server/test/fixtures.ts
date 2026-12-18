// A suggestion which passes submission: a stark character with a triggered ability
export const card = {
    faction: "stark",
    name: "Test Ranger",
    type: "character",
    loyal: false,
    cost: 3,
    unique: false,
    strength: 3,
    icons: { military: true, intrigue: false, power: false },
    text: "<b>Reaction:</b> After you win a [military] challenge, draw 1 card."
};

export const questions = { iconic: false, intendedGameModes: ["Joust"] };
// This card trips the pivot point balance rule, which a submission must answer for
export const checklistJustifications = { pivotPointBalance: "Balanced by its cost" };
