import {it,expect} from "vitest";
import {refersToOpenedPage, wantsScreen} from "../src/screen-context";
import {parseLine} from "../src/protocol";
it("does not attach unrelated screenshots to general questions",()=>{
  for(const q of ["How does a blimp work?","Explain how a turbine works","Show me a molecule","Tell me a joke"]) expect(wantsScreen(q)).toBe(false);
  for(const q of ["What am I looking at?","Explain this button","Where should I click?","Circle the settings button","What is this?","Look at my screen","can you explain what is on my page?","Explain this equation","what does this mean here","what's on my screen","explain the wikipedia article"]) expect(wantsScreen(q)).toBe(true);
  for(const q of ["How does a two-stroke engine work?","Explain the derivative","Add more detail to the 3D model","what's a page table in an OS"]) expect(wantsScreen(q)).toBe(false);
});
it("accepts only valid normalized screen marks and focus slots",()=>{
  expect(parseLine('FOCUS 3')).toEqual({k:'focus',box:3});
  expect(parseLine('FOCUS 4')).toBeNull();
  expect(parseLine('DRAW {"k":"screen","shape":"circle","p":[100,100,200,100]}')).toMatchObject({k:'screen',shape:'circle'});
  expect(parseLine('DRAW {"k":"screen","shape":"circle","p":[900,100,200,100]}')).toBeNull();
  expect(parseLine('DRAW {"k":"screen","shape":"click","p":[1,2,3,4]}')).toBeNull();
});

it("after ARS opened a page, questions that point back at it", () => {
    for (const q of ["What did this man do?", "Why is he famous?", "what's this about", "summarize the article"]) expect(refersToOpenedPage(q), q).toBe(true);
    for (const q of ["How does a jet engine work?", "quiz me on photosynthesis"]) expect(refersToOpenedPage(q), q).toBe(false);
});
