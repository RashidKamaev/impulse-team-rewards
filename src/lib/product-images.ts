const images:Record<string,{alt:string;position:string}> = {
  weekend:{alt:'Деревянный дом для отдыха среди деревьев',position:'50% 50%'},
  mug:{alt:'Белая керамическая кружка',position:'50% 80%'},
  shopper:{alt:'Хлопковый шоппер натурального цвета',position:'50% 64%'},
  ceramics:{alt:'Мастер лепит сосуд на гончарном круге',position:'50% 50%'},
  dinner:{alt:'Ужин для двоих за столиком ресторана',position:'50% 75%'},
  desk:{alt:'Блокнот и ручка на рабочем столе',position:'50% 50%'},
};

// Shared by static cards, the live catalog and cart. New demo products inherit
// a relevant category photo until a dedicated product photo is available.
export function productImage(product:{id:string;category?:string}) {
  const id=Object.hasOwn(images,product.id)?product.id:({
    'Кружки':'mug','Одежда':'shopper','Впечатления':'weekend','Гаджеты':'desk',
  } as Record<string,string>)[product.category||'']||'desk';
  return {src:`/assets/products/${id}.webp`,...images[id]};
}
