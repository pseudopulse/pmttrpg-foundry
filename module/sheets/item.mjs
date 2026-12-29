// import { ItemSheet } from "@client/applications/sheets/_module.mjs";
import { validate, handleEffectAddButton, handleEffectCounterChange, handleEffectRemoveButton, handleEffectTriggerChange, handleEffectTypeChange, getEffectsArray } from "../core/effects/effectHelpers.mjs";
import { weaponEffects } from "../core/effects/weaponEffects.mjs";
import { RollContext } from "../core/combat/rollContext.mjs";
import { enrichClashData } from "../core/helpers/clash.mjs";
import { outfitEffects } from "../core/effects/outfitEffects.mjs";
import { findItemOwner } from "../pmttrpg.mjs";
import { pollUserInputConfirm, pollUserInputOptions, pollUserInputText } from "../core/helpers/dialog.mjs";
//

export function calculateTechniqueCost(effects, actor) {
    let effectsList = getEffectsArray("technique");
    let totalCost = 0;

    for (let effect of effects) {
        let def = effectsList.find(x => x.name == effect.name);
        if (def.name == "Emotion Level") {
            totalCost += (def.cost * (1 + actor.system.emotionLevelUsed)) * effect.count;
        }
        else {
            totalCost += def.cost * effect.count;
        }
    }

    return totalCost;
}

//
export class PTItemSheet extends ItemSheet {
    /** @override */
    static get defaultOptions() {
        return foundry.utils.mergeObject(super.defaultOptions, {
            classes: ["pmttrpg", "sheet", "item"],
            width: 600,
            height: 600,
            tabs: [{ contentSelector: ".sheet-body" }]
        });
    }

    /** @override */
    get template() {
        return `systems/pmttrpg/templates/item/item-${this.item.type}.hbs`;
    }

    async getData() {
        const context = super.getData();
        const itemData = this.document.toObject(false);

        // Enrich description info for display
        // Enrichment turns text like `[[/r 1d20]]` into buttons
        context.enrichedDescription = this.item.system.description;

        // Add the item's data to context.data for easier access, as well as flags.

        itemData.system.effects = validate(itemData.system.effects, this.item.type);
        await this.item.update({ "system.effects": itemData.system.effects }, { diff: true, render: true });

        context.system = itemData.system;
        context.flags = itemData.flags;

        context.effectsList = getEffectsArray(this.item.type);

        context.rollContext = new RollContext();
        if (this.item.type == "weapon") {
            context.rollContext.damageType = context.system.damageType;
            context.rollContext.attackType = context.system.attackType;
        }

        context.rollContext.hand = context.system.hand;
        context.rollContext.form = context.system.form;

        context.rollContext.addEffectsList(context.system.effects, this.item.type);
        context.rollContext.processEffects();

        if (this.item.type == "technique") {
            let actor = findItemOwner(this.item);
            context.emotion = actor.system.emotion;

            context.totalCost = calculateTechniqueCost(context.system.effects, actor);

            context.techniqueTooExpensive = context.totalCost > context.emotion;
        }

        context.enrichedClashData = enrichClashData(context.rollContext.getDescription(["Clash Win", "Clash Lose", "On Use"], false, true));

        let optionsM = ["Small", "Medium", "Long", "Sturdy", "Hybrid", "Versatile", "Innate", "Healing", "Thirsty", "Psionic", "Psionic (M)", "Heavy"];
        let optionsR = ["Low Cal", "High Cal", "Reactive", "Hybrid", "Recoil", "Innate", "Healing", "Thirsty", "Psionic"];

        context.forms = context.system.attackType == "Ranged" ? optionsR : optionsM;

        return context;
    }

    async loadEffectsFromClipboard() {
        if (!(await pollUserInputConfirm(game.user, "This will overwrite all of the effects on this item. Are you sure?"))) {
            return;
        }

        let text = await pollUserInputText(game.user, 'Paste effect data below (select the square of cells in sheets and hit copy).', 'paste here');

        const rows = text
            .trim()
            .split(/\r?\n/)
            .map(line => line.split("\t").map(x => x.trim()));

        if (rows.some(row => row.some(cell => this.isTrigger(cell)))) {
            console.log("read v16");
            await this.loadEffectsFromClipboardv16(text);
        }
        else {
            console.log('read v15');
            await this.loadEffectsFromClipboardv15(text);
        }
    }

    async loadEffectsFromClipboardv15(text) {
        await this.item.update({ "system.effects": [] }, { diff: true, render: true });

        let rows = text
            .trim()
            .split("\n")
            .map(line => line.split(/\t+/).map(x => x.trim()))
            .filter(row => row.length >= 2)
            .filter(row => !row.every(x => x === "---" || x === ""));

        rows = rows[0];

        const result = [];

        for (let i = 0; i < rows.length; i++) {
            const element = rows[i];
            if (element == "---" || element == "" || !Object.is(Number(element), NaN)) {
                continue;
            }

            result.push([element.replace(/[^a-zA-Z0-9\s]/g, '').replace(/\([^)]*\)|\[[^\]]*\]/g, ''), rows[i + 2]]);
        }

        let effects = this.item.system.effects;
        
        for (let effect of result) {
            let def = getEffectsArray(this.item.type).find(x => x.name == effect[0]);
            if (def == null) {
                let matches = getEffectsArray(this.item.type).filter(x => x.name.includes(effect[0]));

                if (matches.length == 0) {
                    continue;
                }

                if (matches.length == 1) {
                    def = matches[0];
                }

                if (matches.length > 1) {
                    let options = [];

                    for (let match of matches) {
                        options.push({
                            name: match.name
                        });
                    }

                    let eff = await pollUserInputOptions(game.user, `Select possible match for missing effect "${effect[0]}"`, options);

                    def = getEffectsArray(this.item.type).find(x => x.name == eff);

                    if (def == null) {
                        continue;
                    }
                }
            }

            effects.push({
                name: def.name,
                trigger: def.validTriggers[0],
                count: Object.is(Number(effect[1]), NaN) ? 0 : Number(effect[1]),
                index: effects.length
            });
        }

        await this.item.update({ "system.effects": effects }, { diff: true, render: true });
    }

    async loadEffectsFromClipboardv16(text) {
        await this.item.update({ "system.effects": [] }, { diff: true, render: true });

        const rows = text
            .trim()
            .split(/\r\n|\n|\r/)
            .map(line => line.split("\t").map(x => x.trim()))[0]
            .filter(x => x != "");

        const result = [];

        let nameColumns = [];

        for (let i = 0; i < rows.length; i++) {
            if (this.isTrigger(rows[i])) {
                continue;
            }

            if (!Object.is(Number(rows[i]), NaN)) {
                continue;
            }

            nameColumns.push(i);
        }

        let c = 0;

        for (const nameIndex of nameColumns) {
            c++;
            const name = rows[nameIndex];
            if (name == undefined) {
                continue;
            }

            let trigger = '';
            let count = 0;

            let nextNameIndex = nameColumns.find(
                index => index > nameIndex
            ) ?? rows.length;

            if (c % 2 != 0) {
                nextNameIndex = nameColumns.find(
                    index => index > nextNameIndex
                ) ?? rows.length;
            }

            let skipped = c % 2 != 0;

            for (let i = nameIndex; i < nextNameIndex; i++) {
                if (rows[i] == '' || rows[i] == "") {
                    continue;
                }

                if (!isNaN(rows[i])) {
                    count = Number(rows[i]);
                }

                if (this.isTrigger(rows[i])) {
                    if (!skipped) {
                        skipped = true;
                        continue;
                    }
                    else {
                        trigger = rows[i];
                        break;
                    }
                }
            }

            result.push({
                name: name
                    .replace(/\([^)]*\)|\[[^\]]*\]/g, '')
                    .replace(/[^a-zA-Z0-9\s]/g, '')
                    .trim(),
                count: count,
                trigger: trigger
            });
        }

        let effects = [];

        for (const effect of result) {
            let def = getEffectsArray(this.item.type).find(x => x.name === effect.name);

            if (def == null) {
                let matches = getEffectsArray(this.item.type).filter(x => x.name.includes(effect.name));

                if (matches.length === 0) {
                    continue;
                }

                if (matches.length === 1) {
                    def = matches[0];
                }

                if (matches.length > 1) {
                    let options = matches.map(match => ({
                        name: match.name
                    }));

                    let eff = await pollUserInputOptions(game.user, `Select possible match for missing effect "${effect.name}"`, options);

                    def = getEffectsArray(this.item.type).find(x => x.name === eff);

                    if (def == null) {
                        continue;
                    }
                }
            }

            effects.push({
                name: def.name,
                trigger: this.matchTrigger(effect.trigger, def),
                count: Number.isNaN(Number(effect.count))
                    ? 0
                    : Number(effect.count),
                index: effects.length
            });
        }

        await this.item.update({ "system.effects": effects }, { diff: true, render: true });
    }

    matchTrigger(text, effect) {
        // "Round End", "Clash Win", "Clash Lose", "On Use", "Always Active", "On Crit", "Devastating Hit", 
        // "Tremor Burst", "Sinking Burst", "Rupture Burst", "Augment Passive", "Combat Start", "Round Start", "Effective Heal"

        let result = "";

        if (text == "On CW") result = "Clash Win";
        if (text == "On CL") result = "Clash Lose";
        if (text == "On Use" || (text == "Always Active" && effect.validTriggers.includes("On Use") && !effect.validTriggers.includes("Always Active"))) result = "On Use";
        if (text == "Always Active" || (text == "On Use" && effect.validTriggers.includes("Always Active") && !effect.validTriggers.includes("On Use"))) result = "Always Active";
        if (text == "On Burst") {
            if (effect.validTriggers.includes("Sinking Burst")) result = "Sinking Burst";
            if (effect.validTriggers.includes("Tremor Burst")) result = "Tremor Burst";
            if (effect.validTriggers.includes("Rupture Burst")) result = "Rupture Burst";
            if (effect.validTriggers.includes("Effective Heal")) result = "Effective Heal";
            if (effect.validTriggers.includes("On Crit")) result = "On Crit";
            if (effect.validTriggers.includes("Devastating Hit")) result = "Devastating Hit";
        }

        if (!effect.validTriggers.includes(result)) {
            result = effect.validTriggers[0];
        }

        return result;
    }

    isTrigger(text) {
        return [
            "On CW",
            "On CL",
            "On Use",
            "Always Active",
            "On Burst",
        ].includes(text);
    }

    capitalizeFirstLetter(val) {
        return String(val).charAt(0).toUpperCase() + String(val).slice(1);
    }

    activateListeners(html) {
        super.activateListeners(html);
        
        html.on('click', '.effect-remove-button', (event) => {
            const system = this.document.toObject(false).system;
            handleEffectRemoveButton(event, system.effects);
            this.item.update({ system }, { render: true, diff: true });
        });

        html.on('click', '.effect-add-button', (event) => {
            const system = this.document.toObject(false).system;
            handleEffectAddButton(event, system.effects, this.item.type);
            this.item.update({ system }, { render: true, diff: true });
        });

        html.on('change', '.effect-counter', (event) => {
            const system = this.document.toObject(false).system;
            handleEffectCounterChange(event, system.effects, this.item.type);
            this.item.update({ system }, { render: true, diff: true });
        });

        html.on('click', '.effect-type', (event) => {
            const system = this.document.toObject(false).system;
            handleEffectTypeChange(event, system.effects, this.item.type);
            this.item.update({ system }, { render: true, diff: true });
        });

        html.on('click', '.effect-trigger', (event) => {
            const system = this.document.toObject(false).system;
            handleEffectTriggerChange(event, system.effects, this.item.type);
            this.item.update({ system }, { render: true, diff: true });
        });

        html.on('click', '.wb-typeBtn', (event) => {
            const system = this.document.toObject(false).system;
            system.damageType = event.currentTarget.id;
            this.item.update({ system }, { render: true, diff: true });
        });

        html.on('click', '.sb-typeBtn', (event) => {
            const system = this.document.toObject(false).system;
            system.type = event.currentTarget.id;
            this.item.update({ system }, { render: true, diff: true });
        });

        html.on('click', '.tlb-typeBtn', (event) => {
            const system = this.document.toObject(false).system;
            system.type = event.currentTarget.id;
            this.item.update({ system }, { render: true, diff: true });
        });


        html.on('click', '.wb-attack-type-button', (event) => {
            const system = this.document.toObject(false).system;
            if (system.attackType == "Melee") {
                system.attackType = "Ranged";
            }
            else {
                system.attackType = "Melee";
            }

            this.item.update({ system }, { render: true, diff: true });
        });

        html.on('click', '.wb-weapon-form', (event) => {
            const system = this.document.toObject(false).system;
            
            system.form = event.currentTarget.textContent;

            this.item.update({ system }, { render: true, diff: true });
        });

        html.on('click', '.ob-hand-type-button', (event) => {
            const system = this.document.toObject(false).system;
            let options = ["Balanced", "Armored", "Swift"];

            let array = options;
            let index = array.findIndex(x => x == system.form);
            if (index == -1) index = 0;

            index++;
            if (index >= array.length) {
                index = 0;
            }

            system.form = array[index];

            this.item.update({ system }, { render: true, diff: true });
        });

        html.on('click', '.wb-hand-type-button', (event) => {
            const system = this.document.toObject(false).system;
            let optionsM = ["Offensive 1H", "Offensive 2H", "Defensive 1H", "Defensive 2H", "Expressive 1H", "Expressive 2H"]
            let optionsR = ["Offensive 1H", "Offensive 2H", "Expressive 1H", "Expressive 2H"];

            let array = system.attackType == "Ranged" ? optionsR : optionsM;
            let index = array.findIndex(x => x == system.hand);
            if (index == -1) index = 0;

            index++;
            if (index >= array.length) {
                index = 0;
            }

            system.hand = array[index];

            this.item.update({ system }, { render: true, diff: true });
        });

        html.on('change', '.sb-light-cost', (event) => {
            const system = this.document.toObject(false).system;
            system.light = Math.max(Number(event.currentTarget.value), 0);
            this.item.update({ system }, { render: true, diff: true });
        });

        html.on('click', '.rt-drpbtn', (event) => {
            const system = this.document.toObject(false).system;
            const type = event.currentTarget.dataset.resType;
            const cat = event.currentTarget.dataset.resCat;
            const val = event.currentTarget.dataset.resVal;

            switch (type) {
                case "Slash":
                    if (cat == "Stg") {
                        system.slashResST = val;
                    }
                    else {
                        system.slashRes = val;
                    }
                    break;
                case "Pierce":
                    if (cat == "Stg") {
                        system.pierceResST = val;
                    }
                    else {
                        system.pierceRes = val;
                    }
                    break;
                case "Blunt":
                    if (cat == "Stg") {
                        system.bluntResST = val;
                    }
                    else {
                        system.bluntRes = val;
                    }
                    break;
                default:
                    break;
            }

            this.item.update({ system }, { render: true, diff: true });
        });

        html.on('click', '.ise-import', async (ev) => {
            await this.loadEffectsFromClipboard();
        });
    }
}