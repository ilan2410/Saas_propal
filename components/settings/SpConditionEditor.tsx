'use client';

import { useId, useState } from 'react';
import { Plus, Trash2, GripVertical } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { filterCatalogueByFiltre } from '@/lib/sp/evaluateConditions';
import type {
  SpGroupeConditions,
  SpCondition,
  SpConditionOperateur,
  SpConditionLogique,
  SpQuestion,
  CatalogueProduit,
} from '@/types';

interface Props {
  groupes: SpGroupeConditions[];
  logiqueRacine: SpConditionLogique;
  onChange: (groupes: SpGroupeConditions[], logique: SpConditionLogique) => void;
  /** All other questions in the same template (for "reponse_question" source) */
  otherQuestions: SpQuestion[];
  /** Catalogue products (for "catalogue" source) */
  catalogueProduits?: CatalogueProduit[];
  /** Enable "suggestions" source (SuggestionsSpCompletes fields) */
  enableSuggestionsSource?: boolean;
  modeDirect?: boolean;
}

const OPERATEURS: { value: SpConditionOperateur; label: string }[] = [
  { value: 'egal', label: '= Égal' },
  { value: 'different', label: '≠ Différent' },
  { value: 'vide', label: 'Est vide' },
  { value: 'non_vide', label: 'N\'est pas vide' },
  { value: 'contient', label: 'Contient' },
  { value: 'ne_contient_pas', label: 'Ne contient pas' },
  { value: 'superieur', label: '> Supérieur' },
  { value: 'inferieur', label: '< Inférieur' },
  { value: 'plus_de_elements', label: '> N éléments' },
  { value: 'moins_de_elements', label: '< N éléments' },
  { value: 'element_ou', label: 'Contient un de…' },
];

const SOURCES: { value: SpCondition['source']; label: string }[] = [
  { value: 'reponse_question', label: 'Réponse à une question' },
  { value: 'catalogue', label: 'Catalogue produits' },
  { value: 'panier_mot', label: 'Mot dans le panier SP' },
];

// Operators available for the "panier_mot" source (count of word occurrences).
const PANIER_MOT_OPERATEURS: { value: SpConditionOperateur; label: string }[] = [
  { value: 'superieur', label: 'Apparaît plus de' },
  { value: 'inferieur', label: 'Apparaît moins de' },
  { value: 'egal', label: 'Apparaît exactement' },
  { value: 'quantite_entre', label: 'Apparaît entre' },
];

const SOURCES_WITH_SUGGESTIONS: { value: SpCondition['source']; label: string }[] = [
  ...SOURCES,
  { value: 'suggestions', label: 'Données SP calculées' },
];

const SUGGESTIONS_FIELDS: { value: string; label: string }[] = [
  { value: 'sp_est_economie',       label: 'Est une économie (Oui/Non)' },
  { value: 'sp_taux_economie_pct',  label: 'Taux d\'économie (%)' },
  { value: 'sp_economie_mensuelle', label: 'Économie mensuelle (€)' },
  { value: 'sp_economie_annuelle',  label: 'Économie annuelle (€)' },
  { value: 'sp_total_actuel',       label: 'Total actuel (€)' },
  { value: 'sp_total_propose',      label: 'Total proposé (€)' },
];

// Operators shown when source is 'catalogue' (checks if a product is selected in SP)
const CATALOGUE_OPERATEURS: { value: SpConditionOperateur; label: string }[] = [
  { value: 'non_vide', label: 'Est présent dans le panier SP' },
  { value: 'vide', label: 'Est absent du panier SP' },
  { value: 'quantite_superieure', label: 'Quantité totale >' },
  { value: 'quantite_inferieure', label: 'Quantité totale <' },
  { value: 'quantite_egale', label: 'Quantité totale =' },
  { value: 'quantite_entre', label: 'Quantité totale comprise entre' },
];

// Catalogue operators that require a numeric quantity threshold stored in `valeur`.
const CATALOGUE_QUANTITE_OPERATEURS: SpConditionOperateur[] = [
  'quantite_superieure',
  'quantite_inferieure',
  'quantite_egale',
  'quantite_entre',
];
const CATALOGUE_OPERATEUR_VALUES: SpConditionOperateur[] = [
  'non_vide',
  'vide',
  ...CATALOGUE_QUANTITE_OPERATEURS,
];

const NEEDS_VALUE: SpConditionOperateur[] = [
  'egal', 'different', 'contient', 'ne_contient_pas',
  'superieur', 'inferieur', 'plus_de_elements', 'moins_de_elements', 'element_ou',
];

const QUESTION_VALUE_SELECT_OPERATORS: SpConditionOperateur[] = [
  'egal',
  'different',
  'contient',
  'ne_contient_pas',
];

function generateId() {
  return Math.random().toString(36).slice(2, 10);
}

function emptyCondition(modeDirect: boolean): SpCondition {
  if (modeDirect) return { id: generateId(), source: 'catalogue', operateur: 'non_vide' };
  return {
    id: generateId(),
    source: 'reponse_question',
    operateur: 'egal',
    valeur: '',
  };
}

function getQuestionSelectableValues(question?: SpQuestion): string[] {
  if (!question) return [];

  if (question.affichage === 'oui_non') {
    return ['Oui', 'Non'];
  }

  if (
    question.affichage === 'boutons_choix_unique' ||
    question.affichage === 'boutons_choix_multiple' ||
    question.affichage === 'liste_deroulante' ||
    question.affichage === 'choix_liste_manuelle'
  ) {
    return (question.options_manuelles ?? []).filter(Boolean);
  }

  return [];
}

function CatalogueConditionInput({ value, catalogue, onChange }: {
  value: string;
  catalogue?: CatalogueProduit[];
  onChange: (name: string) => void;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const label = catalogue?.find((product) => product.id === value)?.nom ?? value;
  const query = label.trim().toLocaleLowerCase('fr');
  const showSuggestions = open && Boolean(query && catalogue?.length);
  const names = showSuggestions
    ? [...new Set(catalogue?.map((product) => product.nom).filter((name) => name.toLocaleLowerCase('fr').includes(query)))]
    : [];
  const activeIndex = Math.min(index, names.length - 1);

  const select = (name: string) => {
    onChange(name);
    setOpen(false);
  };

  return (
    <div className="w-60 max-w-full">
      <Popover open={showSuggestions} onOpenChange={setOpen}>
        <PopoverAnchor asChild>
          <input
            role="combobox"
            aria-label="Rechercher un produit"
            aria-autocomplete="list"
            aria-expanded={showSuggestions}
            aria-controls={showSuggestions ? listId : undefined}
            aria-activedescendant={activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
            autoComplete="off"
            placeholder="Rechercher un produit…"
            title={label || undefined}
            value={label}
            onFocus={() => {
              setIndex(0);
              setOpen(true);
            }}
            onClick={() => setOpen(true)}
            onBlur={() => setOpen(false)}
            onChange={(event) => {
              onChange(event.target.value);
              setIndex(0);
              setOpen(true);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'Escape' && showSuggestions) {
                event.preventDefault();
                event.stopPropagation();
                setOpen(false);
              } else if (event.key === 'Enter' && activeIndex >= 0) {
                event.preventDefault();
                select(names[activeIndex]);
              } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && query) {
                event.preventDefault();
                setOpen(true);
                const next = event.key === 'ArrowDown'
                  ? Math.max(0, Math.min(activeIndex + 1, names.length - 1))
                  : Math.max(0, activeIndex - 1);
                setIndex(next);
                document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: 'nearest' });
              }
            }}
            className="w-full rounded border border-gray-300 bg-white px-2 py-1"
          />
        </PopoverAnchor>
        <PopoverContent
          align="start"
          collisionPadding={8}
          className="w-[min(26rem,calc(100vw-2rem))] p-1"
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onInteractOutside={(event) => {
            if (event.target instanceof HTMLElement && event.target.getAttribute('aria-controls') === listId) {
              event.preventDefault();
            }
          }}
        >
          <div id={listId} role="listbox" aria-label="Produits" className="max-h-60 overflow-y-auto">
            {names.map((name, optionIndex) => (
              <button
                key={name}
                id={`${listId}-${optionIndex}`}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={optionIndex === activeIndex}
                className="block w-full cursor-pointer rounded px-2 py-1.5 text-left text-sm whitespace-normal [overflow-wrap:anywhere] aria-selected:bg-accent"
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={() => setIndex(optionIndex)}
                onClick={() => select(name)}
              >
                {name}
              </button>
            ))}
            {names.length === 0 && <p className="px-2 py-1.5 text-sm text-gray-500">Aucun produit trouvé.</p>}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}

export function SpConditionEditor({ groupes: localGroupes, logiqueRacine: localLogique, onChange: emit, otherQuestions, catalogueProduits, enableSuggestionsSource, modeDirect = false }: Props) {
  const availableSources = (enableSuggestionsSource ? SOURCES_WITH_SUGGESTIONS : SOURCES)
    .filter((source) => !modeDirect || source.value !== 'reponse_question');
  const catalogueCategories = Array.from(
    new Set((catalogueProduits ?? []).map((p) => p.categorie).filter(Boolean)),
  ).sort();
  const addGroupe = () => {
    emit([...localGroupes, { id: generateId(), conditions: [emptyCondition(modeDirect)], logique_groupe: 'ET' }], localLogique);
  };

  const removeGroupe = (groupeId: string) => {
    emit(localGroupes.filter((g) => g.id !== groupeId), localLogique);
  };

  const updateGroupe = (groupeId: string, patch: Partial<SpGroupeConditions>) => {
    emit(
      localGroupes.map((g) => (g.id === groupeId ? { ...g, ...patch } : g)),
      localLogique,
    );
  };

  const addCondition = (groupeId: string) => {
    updateGroupe(groupeId, {
      conditions: [
        ...(localGroupes.find((g) => g.id === groupeId)?.conditions ?? []),
        emptyCondition(modeDirect),
      ],
    });
  };

  const removeCondition = (groupeId: string, condId: string) => {
    const grp = localGroupes.find((g) => g.id === groupeId);
    if (!grp) return;
    const conditions = grp.conditions.filter((c) => c.id !== condId);
    if (conditions.length === 0) {
      removeGroupe(groupeId);
      return;
    }
    updateGroupe(groupeId, { conditions });
  };

  const updateCondition = (groupeId: string, condId: string, patch: Partial<SpCondition>) => {
    const grp = localGroupes.find((g) => g.id === groupeId);
    if (!grp) return;
    updateGroupe(groupeId, {
      conditions: grp.conditions.map((c) => (c.id === condId ? { ...c, ...patch } : c)),
    });
  };

  if (localGroupes.length === 0) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-gray-500">Aucune condition configurée.</p>
        <Button size="sm" variant="outline" onClick={addGroupe}>
          <Plus className="w-3.5 h-3.5 mr-1" /> Ajouter une condition
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Root logic selector */}
      {localGroupes.length > 1 && (
        <div className="flex items-center gap-2 text-xs text-gray-600">
          <span>Si</span>
          <select
            value={localLogique}
            onChange={(e) => emit(localGroupes, e.target.value as SpConditionLogique)}
            className="px-2 py-1 border border-gray-300 rounded text-xs bg-white"
          >
            <option value="ET">TOUS les groupes</option>
            <option value="OU">AU MOINS UN groupe</option>
          </select>
          <span>sont vrais</span>
        </div>
      )}

      {localGroupes.map((groupe, gi) => (
        <div key={groupe.id} className="border border-gray-200 rounded-lg p-3 bg-white space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <GripVertical className="w-3.5 h-3.5 text-gray-300" />
              <span className="text-xs font-semibold text-gray-500">Groupe {gi + 1}</span>
              {groupe.conditions.length > 1 && (
                <select
                  value={groupe.logique_groupe ?? 'ET'}
                  onChange={(e) =>
                    updateGroupe(groupe.id, { logique_groupe: e.target.value as SpConditionLogique })
                  }
                  className="px-2 py-0.5 border border-gray-200 rounded text-xs bg-gray-50"
                >
                  <option value="ET">ET (toutes)</option>
                  <option value="OU">OU (au moins une)</option>
                </select>
              )}
            </div>
            <button
              onClick={() => removeGroupe(groupe.id)}
              className="text-gray-400 hover:text-red-500 transition-colors"
              title="Supprimer le groupe"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>

          {groupe.conditions.map((cond) => (
            <div key={cond.id} className="flex flex-wrap items-center gap-2 pl-4 text-xs">
              {(() => {
                const selectedQuestion = cond.source === 'reponse_question'
                  ? otherQuestions.find((q) => q.id === cond.question_id)
                  : undefined;
                const isCatalogueQuestion = selectedQuestion?.source === 'catalogue';
                const filteredCatalogueProducts = (() => {
                  if (!isCatalogueQuestion || !catalogueProduits?.length) return [];
                  if (selectedQuestion?.filtres_catalogue) {
                    return filterCatalogueByFiltre(catalogueProduits, selectedQuestion.filtres_catalogue);
                  }
                  return catalogueProduits;
                })();
                const selectableValues = getQuestionSelectableValues(selectedQuestion);
                const useCatalogueProductSelect =
                  cond.source === 'reponse_question' &&
                  filteredCatalogueProducts.length > 0 &&
                  QUESTION_VALUE_SELECT_OPERATORS.includes(cond.operateur);
                const useSelectForValue =
                  cond.source === 'reponse_question' &&
                  !isCatalogueQuestion &&
                  selectableValues.length > 0 &&
                  QUESTION_VALUE_SELECT_OPERATORS.includes(cond.operateur);

                return (
                  <>
              {/* Source */}
              <select
                value={cond.source}
                onChange={(e) => {
                  const newSource = e.target.value as SpCondition['source'];
                  updateCondition(groupe.id, cond.id, {
                    source: newSource,
                    question_id: undefined,
                    variable_sa: undefined,
                    filtre_catalogue: undefined,
                    mot_cle: undefined,
                    valeur: undefined,
                    valeur_max: undefined,
                    // Pick a valid default operator for the new source
                    operateur: newSource === 'panier_mot'
                      ? 'superieur'
                      : newSource === 'catalogue'
                        ? 'non_vide'
                        : 'egal',
                  });
                }}
                className="px-2 py-1 border border-gray-300 rounded bg-white"
              >
                {modeDirect && cond.source === 'reponse_question' && (
                  <option value="reponse_question" disabled>Réponse à une question (indisponible)</option>
                )}
                {availableSources.map((s) => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </select>
              {modeDirect && cond.source === 'reponse_question' && (
                <p className="basis-full text-amber-700">
                  Cette condition est inactive en mode direct. Choisissez une autre source pour la remplacer.
                </p>
              )}

              {/* Field selector (for suggestions) */}
              {cond.source === 'suggestions' && (
                <select
                  value={cond.variable_sa ?? ''}
                  onChange={(e) =>
                    updateCondition(groupe.id, cond.id, { variable_sa: e.target.value || undefined })
                  }
                  className="px-2 py-1 border border-gray-300 rounded bg-white max-w-56"
                >
                  <option value="">-- Champ --</option>
                  {SUGGESTIONS_FIELDS.map((f) => (
                    <option key={f.value} value={f.value}>{f.label}</option>
                  ))}
                </select>
              )}

              {/* Question selector (for reponse_question) */}
              {cond.source === 'reponse_question' && (
                <select
                  value={cond.question_id ?? ''}
                  onChange={(e) =>
                    updateCondition(groupe.id, cond.id, { question_id: e.target.value || undefined })
                  }
                  className="px-2 py-1 border border-gray-300 rounded bg-white max-w-48 truncate"
                >
                  <option value="">-- Question --</option>
                  {otherQuestions
                    .filter((q) => q.actif || q.id === cond.question_id)
                    .map((q) => (
                      <option key={q.id} value={q.id}>
                        {q.libelle.length > 40 ? q.libelle.slice(0, 40) + '…' : q.libelle}
                        {!q.actif ? ' (inactive)' : ''}
                      </option>
                    ))}
                </select>
              )}

              {cond.source === 'catalogue' && (
                <CatalogueConditionInput
                  catalogue={catalogueProduits}
                  value={cond.filtre_catalogue?.produits_ids?.[0] ?? (!CATALOGUE_QUANTITE_OPERATEURS.includes(cond.operateur) && cond.valeur != null ? String(cond.valeur) : '')}
                  onChange={(nom) => {
                    updateCondition(groupe.id, cond.id, {
                      filtre_catalogue: nom ? { produits_ids: [nom] } : undefined,
                      valeur: CATALOGUE_QUANTITE_OPERATEURS.includes(cond.operateur) ? cond.valeur : undefined,
                      operateur: CATALOGUE_OPERATEUR_VALUES.includes(cond.operateur) ? cond.operateur : 'non_vide',
                    });
                  }}
                />
              )}

              {/* Mot + catégorie (for panier_mot) */}
              {cond.source === 'panier_mot' && (
                <>
                  <span className="text-gray-500">le mot</span>
                  <input
                    value={cond.mot_cle ?? ''}
                    onChange={(e) =>
                      updateCondition(groupe.id, cond.id, { mot_cle: e.target.value || undefined })
                    }
                    placeholder="ex: poste"
                    className="px-2 py-1 border border-gray-300 rounded bg-white w-32"
                  />
                  <span className="text-gray-500">dans</span>
                  <select
                    value={cond.filtre_catalogue?.categories?.[0] ?? ''}
                    onChange={(e) => {
                      const cat = e.target.value;
                      updateCondition(groupe.id, cond.id, {
                        filtre_catalogue: cat ? { categories: [cat as never] } : undefined,
                      });
                    }}
                    className="px-2 py-1 border border-gray-300 rounded bg-white max-w-44"
                  >
                    <option value="">Toutes catégories</option>
                    {catalogueCategories.map((cat) => (
                      <option key={cat} value={cat}>{cat}</option>
                    ))}
                  </select>
                </>
              )}

              {/* Operator — limited set for catalogue / panier_mot sources */}
              <select
                value={cond.operateur}
                onChange={(e) => {
                  const operateur = e.target.value as SpConditionOperateur;
                  const legacyProduct = cond.source === 'catalogue' && !cond.filtre_catalogue &&
                    !CATALOGUE_QUANTITE_OPERATEURS.includes(cond.operateur) && typeof cond.valeur === 'string' && cond.valeur.trim();
                  updateCondition(groupe.id, cond.id, legacyProduct
                    ? { operateur, filtre_catalogue: { produits_ids: [legacyProduct] }, valeur: undefined }
                    : { operateur });
                }}
                className="px-2 py-1 border border-gray-300 rounded bg-white"
              >
                {(cond.source === 'catalogue'
                  ? CATALOGUE_OPERATEURS
                  : cond.source === 'panier_mot'
                    ? PANIER_MOT_OPERATEURS
                    : OPERATEURS
                ).map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>

              {/* Numeric threshold for catalogue quantity operators and panier_mot occurrences */}
              {((cond.source === 'catalogue' && CATALOGUE_QUANTITE_OPERATEURS.includes(cond.operateur)) ||
                cond.source === 'panier_mot') && (
                <>
                  <input
                    type="number"
                    min={0}
                    value={cond.valeur != null ? String(cond.valeur) : ''}
                    onChange={(e) =>
                      updateCondition(groupe.id, cond.id, { valeur: e.target.value })
                    }
                    placeholder={cond.operateur === 'quantite_entre' ? 'Min' : cond.source === 'panier_mot' ? 'Fois' : 'Quantité'}
                    className="px-2 py-1 border border-gray-300 rounded bg-white w-24"
                  />
                  {cond.source === 'panier_mot' && cond.operateur !== 'quantite_entre' && (
                    <span className="text-gray-500">fois</span>
                  )}
                  {cond.operateur === 'quantite_entre' && (
                    <>
                      <span className="text-gray-500">et</span>
                      <input
                        type="number"
                        min={0}
                        value={cond.valeur_max != null ? String(cond.valeur_max) : ''}
                        onChange={(e) =>
                          updateCondition(groupe.id, cond.id, { valeur_max: e.target.value })
                        }
                        placeholder="Max"
                        className="px-2 py-1 border border-gray-300 rounded bg-white w-24"
                      />
                    </>
                  )}
                </>
              )}

              {/* Value input for 'suggestions' source */}
              {NEEDS_VALUE.includes(cond.operateur) && cond.source === 'suggestions' && (
                <input
                  value={cond.valeur != null ? String(cond.valeur) : ''}
                  onChange={(e) =>
                    updateCondition(groupe.id, cond.id, { valeur: e.target.value })
                  }
                  placeholder="Valeur (ex: 15, Oui)"
                  className="px-2 py-1 border border-gray-300 rounded bg-white w-36"
                />
              )}

              {/* Value — hidden for catalogue source because the product filter drives the condition */}
              {NEEDS_VALUE.includes(cond.operateur) && cond.source !== 'catalogue' && cond.source !== 'suggestions' && (
                useCatalogueProductSelect ? (
                  <select
                    value={cond.valeur != null ? String(cond.valeur) : ''}
                    onChange={(e) =>
                      updateCondition(groupe.id, cond.id, { valeur: e.target.value })
                    }
                    className="px-2 py-1 border border-gray-300 rounded bg-white min-w-40 max-w-56"
                  >
                    <option value="">-- Produit --</option>
                    {filteredCatalogueProducts.map((p) => (
                      <option key={p.id} value={p.nom}>
                        {p.nom}
                      </option>
                    ))}
                  </select>
                ) : useSelectForValue ? (
                  <select
                    value={cond.valeur != null ? String(cond.valeur) : ''}
                    onChange={(e) =>
                      updateCondition(groupe.id, cond.id, { valeur: e.target.value })
                    }
                    className="px-2 py-1 border border-gray-300 rounded bg-white min-w-40 max-w-56"
                  >
                    <option value="">-- Valeur --</option>
                    {selectableValues.map((value) => (
                      <option key={value} value={value}>{value}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    value={cond.valeur != null ? String(cond.valeur) : ''}
                    onChange={(e) =>
                      updateCondition(groupe.id, cond.id, { valeur: e.target.value })
                    }
                    placeholder="Valeur"
                    className="px-2 py-1 border border-gray-300 rounded bg-white w-32"
                  />
                )
              )}

              <button
                onClick={() => removeCondition(groupe.id, cond.id)}
                className="text-gray-400 hover:text-red-500 transition-colors"
                title="Supprimer"
              >
                <Trash2 className="w-3 h-3" />
              </button>
                  </>
                );
              })()}
            </div>
          ))}

          <button
            onClick={() => addCondition(groupe.id)}
            className="text-xs text-blue-600 hover:text-blue-800 pl-4 flex items-center gap-1"
          >
            <Plus className="w-3 h-3" /> Ajouter une condition
          </button>
        </div>
      ))}

      <Button size="sm" variant="outline" onClick={addGroupe}>
        <Plus className="w-3.5 h-3.5 mr-1" /> Ajouter un groupe
      </Button>
    </div>
  );
}
