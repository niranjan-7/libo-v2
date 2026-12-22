import type { Book } from './search';

/** The sample shelf. Sultana's Dream stands where the film finds it. */
export const BOOKS: Book[] = [
  { title: 'Gitanjali', author: 'Rabindranath Tagore', year: 1910, rack: 'A', shelf: 1 },
  { title: 'Leaves of Grass', author: 'Walt Whitman', year: 1855, rack: 'A', shelf: 4 },
  { title: 'The Golden Threshold', author: 'Sarojini Naidu', year: 1905, rack: 'A', shelf: 2 },
  { title: 'The Adventures of Sherlock Holmes', author: 'Arthur Conan Doyle', year: 1892, rack: 'B', shelf: 2 },
  { title: 'The Moonstone', author: 'Wilkie Collins', year: 1868, rack: 'B', shelf: 5, due: '14 January' },
  { title: 'The Mysterious Affair at Styles', author: 'Agatha Christie', year: 1920, rack: 'B', shelf: 1 },
  { title: 'Pride and Prejudice', author: 'Jane Austen', year: 1813, rack: 'C', shelf: 1, due: '9 January' },
  { title: 'Jane Eyre', author: 'Charlotte Brontë', year: 1847, rack: 'C', shelf: 3 },
  { title: 'Middlemarch', author: 'George Eliot', year: 1871, rack: 'C', shelf: 4 },
  { title: 'Devdas', author: 'Sarat Chandra Chattopadhyay', year: 1917, rack: 'D', shelf: 2 },
  { title: 'Anandamath', author: 'Bankim Chandra Chattopadhyay', year: 1882, rack: 'D', shelf: 1 },
  { title: 'The Home and the World', author: 'Rabindranath Tagore', year: 1916, rack: 'D', shelf: 4 },
  { title: 'The Jungle Book', author: 'Rudyard Kipling', year: 1894, rack: 'E', shelf: 5 },
  { title: 'Alice’s Adventures in Wonderland', author: 'Lewis Carroll', year: 1865, rack: 'E', shelf: 4 },
  { title: 'On the Origin of Species', author: 'Charles Darwin', year: 1859, rack: 'F', shelf: 2 },
  { title: 'Relativity', author: 'Albert Einstein', year: 1916, rack: 'F', shelf: 3, due: '21 January' },
  { title: 'The Story of My Experiments with Truth', author: 'M. K. Gandhi', year: 1927, rack: 'G', shelf: 1 },
  { title: 'My Life', author: 'Isadora Duncan', year: 1927, rack: 'G', shelf: 3 },
  { title: 'Sultana’s Dream', author: 'Rokeya Sakhawat Hossain', year: 1905, rack: 'H', shelf: 3 },
  { title: 'The Time Machine', author: 'H. G. Wells', year: 1895, rack: 'H', shelf: 5 },
  { title: 'Frankenstein', author: 'Mary Shelley', year: 1818, rack: 'H', shelf: 4 },
];
