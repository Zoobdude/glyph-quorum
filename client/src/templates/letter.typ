#set page(paper: "a4", margin: 2.5cm)
#set text(size: 11pt)

#align(right)[
  Your Name \
  Street Address \
  City, Postcode

  #datetime.today().display("[day] [month repr:long] [year]")
]

Recipient Name \
Organisation \
Street Address

#v(1em)
Dear Recipient,

#lorem(60)

#lorem(40)

Yours sincerely,

#v(2em)
Your Name
